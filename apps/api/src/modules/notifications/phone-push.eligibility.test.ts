import assert from 'node:assert/strict'
import test from 'node:test'
import type { PGlite } from '@electric-sql/pglite'
import { createFcmSender } from './fcm-sender.ts'
import { createPhonePush } from './phone-push.ts'
import { createPhonePushTestDatabase, fakeFcm, identityOf, insertNotice, seedPhoneUser, usePushEnv } from './phone-push.test.helper.ts'

usePushEnv()

/** Manila wall-clock time on 2026-11-29 (UTC+8, no daylight saving) as a Date; hours below 8 roll into the previous UTC day. */
const manila = (hour: number, minute = 0, day = 29) => new Date(Date.UTC(2026, 10, day, hour - 8, minute))
/** A naive timestamp literal for a notifications column; the test database session runs in UTC. */
const naive = (date: Date) => date.toISOString().slice(0, 19).replace('T', ' ')
const pushedData = (fake: ReturnType<typeof fakeFcm>) => fake.calls.filter(c => c.url.endsWith('messages:send')).map(c => JSON.parse(c.body).message.data as { type: string; count: string })

test('reminders created at 22:00 Manila wait, a deleted one is dropped, and 07:00 sends one combined push (D-04, D-05)', async () => {
  const { pg, pool } = await createPhonePushTestDatabase()
  const fake = fakeFcm()
  const service = createPhonePush(pool, createFcmSender({ transport: fake.transport }).send)
  const user = await seedPhoneUser(pg)
  await service.register(identityOf(user), { id: 'fidtrace_0001_abcdefgh' })
  await pg.query(`UPDATE phone_push_devices SET registered_at=$1::timestamptz`, [manila(20).toISOString()])

  const created = naive(manila(22))
  await insertNotice(pg, { userId: user.userId, triggerType: 'Due Date', sourceType: 'Borrow Transaction', dedupeKey: 'loan:1:due-12h', notificationTimestamp: created, deliveredAt: created })
  await insertNotice(pg, { userId: user.userId, triggerType: 'Overdue Penalty', sourceType: 'Borrow Transaction', dedupeKey: 'loan:2:overdue', notificationTimestamp: created, deliveredAt: created })
  const doomed = await insertNotice(pg, { userId: user.userId, triggerType: 'Due Date', sourceType: 'Borrow Transaction', dedupeKey: 'loan:3:due-12h', notificationTimestamp: created, deliveredAt: created })

  for (const quiet of [manila(22), manila(23, 30), manila(6, 59, 30)]) {
    if (quiet.getTime() === manila(6, 59, 30).getTime()) await pg.query('UPDATE notifications SET deleted_at=$1::timestamp WHERE notification_id=$2', [naive(manila(6, 0, 30)), doomed])
    const result = await service.deliver(quiet)
    assert.equal(result.sent, 0, quiet.toISOString())
    assert.ok(result.held > 0, `${quiet.toISOString()} holds the rows`)
  }
  assert.equal(fake.sends(), 0)

  const morning = await service.deliver(manila(7, 0, 30))
  assert.deepEqual(morning, { sent: 1, retired: 0, failed: 0, held: 0, configured: true })
  assert.deepEqual(pushedData(fake), [{ type: 'updates', count: '2' }])
  const states = (await pg.query<{ state: string; dedupe_key: string }>(`SELECT p.state,n.dedupe_key FROM phone_push_deliveries p JOIN notifications n USING (notification_id) ORDER BY n.dedupe_key`)).rows
  assert.deepEqual(states.map(r => [r.dedupe_key, r.state]), [['loan:1:due-12h', 'Accepted'], ['loan:2:overdue', 'Accepted'], ['loan:3:due-12h', 'Dropped']])
  assert.equal((await service.deliver(manila(7, 1, 30))).sent, 0)
  assert.equal(fake.sends(), 1)
})
