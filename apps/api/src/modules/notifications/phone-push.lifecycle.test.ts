import assert from 'node:assert/strict'
import test from 'node:test'
import type { PGlite } from '@electric-sql/pglite'
import { createFcmSender } from './fcm-sender.ts'
import { createPhonePush } from './phone-push.ts'
import { createPhonePushTestDatabase, fakeFcm, identityOf, releaseAnnouncement, revokeSession, seedPhoneUser, usePushEnv } from './phone-push.test.helper.ts'

usePushEnv()
const FID = 'fidlife_0001_abcdefgh'
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000)

async function setup() {
  const { pg, pool } = await createPhonePushTestDatabase()
  const fake = fakeFcm()
  const service = createPhonePush(pool, createFcmSender({ transport: fake.transport }).send)
  const user = await seedPhoneUser(pg)
  await service.register(identityOf(user), { id: FID })
  return { pg, fake, service, user }
}
const device = async (pg: PGlite, id = FID) => (await pg.query<{ active: boolean; account_id: number }>('SELECT active,account_id FROM phone_push_devices WHERE fcm_id=$1', [id])).rows[0]
const deliveryStates = async (pg: PGlite) => (await pg.query<{ state: string }>('SELECT state FROM phone_push_deliveries ORDER BY delivery_id')).rows.map(r => r.state)

test('a phone whose session was revoked gets nothing, is marked inactive and its pending rows are dropped (D-16)', async () => {
  const { pg, fake, service, user } = await setup()
  // A pending row left over from an earlier failed send must not outlive the session.
  await releaseAnnouncement(pg, user.userId)
  await pg.query(`INSERT INTO phone_push_deliveries(device_id,notification_id,category,next_attempt_at) SELECT device_id,(SELECT min(notification_id) FROM notifications),'announcement',now()+INTERVAL '1 hour' FROM phone_push_devices`)
  await revokeSession(pg, user.sessionId)
  await releaseAnnouncement(pg, user.userId, '2 minutes')
  assert.equal((await service.deliver(later(10))).sent, 0)
  assert.equal(fake.sends(), 0)
  assert.equal((await device(pg)).active, false)
  assert.deepEqual(await deliveryStates(pg), ['Dropped'])
})
