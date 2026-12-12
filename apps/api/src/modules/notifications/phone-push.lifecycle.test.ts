import assert from 'node:assert/strict'
import test from 'node:test'
import type { PGlite } from '@electric-sql/pglite'
import { createFcmSender } from './fcm-sender.ts'
import { createPhonePush } from './phone-push.ts'
import { bumpAuthVersion, createPhonePushTestDatabase, daytime, deactivate, fakeFcm, identityOf, releaseAnnouncement, revokeSession, seedPhoneUser, seedSemester, seedSession, usePushEnv } from './phone-push.test.helper.ts'

usePushEnv()
const FID = 'fidlife_0001_abcdefgh'
const later = daytime

async function setup(role = 'Student') {
  const { pg, pool } = await createPhonePushTestDatabase()
  const fake = fakeFcm()
  const service = createPhonePush(pool, createFcmSender({ transport: fake.transport }).send)
  const user = await seedPhoneUser(pg, { role })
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

/** After `end` runs, the next announcement must not reach the phone, and the phone is swept inactive. */
async function assertSilenced(end: (ctx: Awaited<ReturnType<typeof setup>>) => Promise<unknown>) {
  const ctx = await setup()
  await end(ctx)
  await releaseAnnouncement(ctx.pg, ctx.user.userId)
  assert.equal((await ctx.service.deliver(later(10))).sent, 0)
  assert.equal(ctx.fake.sends(), 0)
  assert.equal((await device(ctx.pg)).active, false)
}

test('a bumped auth_version (password change or reset) silences the phone', () => assertSilenced(({ pg, user }) => bumpAuthVersion(pg, user.accountId)))
test('a deactivated account silences the phone', () => assertSilenced(({ pg, user }) => deactivate(pg, user, 'accounts')))
test('a deactivated user silences the phone', () => assertSilenced(({ pg, user }) => deactivate(pg, user, 'users')))
test('a passed remembered_until silences the phone', () => assertSilenced(({ pg, user }) => pg.query(`UPDATE library_login_sessions SET remembered_until=now()-INTERVAL '1 day' WHERE session_id=$1`, [user.sessionId])))

test('a remembered_until still in the future, and a NULL one, keep the phone live', async () => {
  const { pg, fake, service, user } = await setup()
  await pg.query(`UPDATE library_login_sessions SET remembered_until=now()+INTERVAL '30 days' WHERE session_id=$1`, [user.sessionId])
  await releaseAnnouncement(pg, user.userId)
  assert.equal((await service.deliver(later(10))).sent, 1)
  assert.equal(fake.sends(), 1)
})

test('a session idle for two hours still receives: no idle clause (Pitfall 1, T-10-19)', async () => {
  const { pg, fake, service, user } = await setup()
  await pg.query(`UPDATE library_login_sessions SET last_activity_at=now()-INTERVAL '2 hours' WHERE session_id=$1`, [user.sessionId])
  await releaseAnnouncement(pg, user.userId)
  assert.equal((await service.deliver(later(10))).sent, 1)
  assert.equal(fake.sends(FID), 1)
})

test('another phone signing in revokes the old session: the old phone gets nothing, the new one does', async () => {
  const { pg, fake, service, user } = await setup()
  const second = await seedSession(pg, user)
  await revokeSession(pg, user.sessionId)
  const FID2 = 'fidlife_0002_abcdefgh'
  await service.register(identityOf(second), { id: FID2 })
  await releaseAnnouncement(pg, user.userId)
  assert.equal((await service.deliver(later(10))).sent, 1)
  assert.equal(fake.sends(FID), 0)
  assert.equal(fake.sends(FID2), 1)
})

test('registering a second phone for the account deactivates the first; only the newest receives (D-17)', async () => {
  const { pg, fake, service, user } = await setup()
  const FID2 = 'fidlife_0002_abcdefgh'
  await service.register(identityOf(user), { id: FID2 })
  assert.equal((await device(pg, FID)).active, false)
  assert.equal((await device(pg, FID2)).active, true)
  await releaseAnnouncement(pg, user.userId)
  assert.equal((await service.deliver(later(10))).sent, 1)
  assert.equal(fake.sends(FID), 0)
  assert.equal(fake.sends(FID2), 1)
})

test('an id that moves from account A to B is rebound: A pending rows deleted, registered_at reset, none of A notifications ever sent (D-17, T-10-16)', async () => {
  const { pg, fake, service, user: a } = await setup()
  const b = await seedPhoneUser(pg)
  const oldNotice = await releaseAnnouncement(pg, a.userId)
  await pg.query(`INSERT INTO phone_push_deliveries(device_id,notification_id,category,next_attempt_at) SELECT device_id,$1,'announcement',now()+INTERVAL '1 hour' FROM phone_push_devices`, [oldNotice])
  const before = (await pg.query<{ t: string }>('SELECT registered_at::text AS t FROM phone_push_devices')).rows[0].t
  await new Promise(resolve => setTimeout(resolve, 20))
  await service.register(identityOf(b), { id: FID })

  const rows = (await pg.query<{ account_id: number; active: boolean; moved: boolean }>('SELECT account_id,active,registered_at>$1::timestamptz AS moved FROM phone_push_devices', [before])).rows
  assert.deepEqual(rows.map(r => [Number(r.account_id), r.active, r.moved]), [[b.accountId, true, true]])
  assert.equal((await pg.query('SELECT 1 FROM phone_push_deliveries')).rows.length, 0, 'A pending rows are gone')

  await releaseAnnouncement(pg, a.userId, '2 minutes')
  const bNotice = await releaseAnnouncement(pg, b.userId, '2 minutes')
  assert.equal((await service.deliver(later(10))).sent, 1)
  assert.equal(fake.sends(FID), 1)
  const queued = (await pg.query<{ notification_id: number }>('SELECT notification_id FROM phone_push_deliveries')).rows.map(r => Number(r.notification_id))
  assert.deepEqual(queued, [bNotice], 'only B notification was ever queued for the shared id')
})

test('a notification of another user is never queued for a phone, whatever else matches (ownership join)', async () => {
  const { pg, fake, service } = await setup()
  const other = await seedPhoneUser(pg)
  await releaseAnnouncement(pg, other.userId)
  assert.equal((await service.deliver(later(10))).sent, 0)
  assert.equal(fake.sends(), 0)
  assert.equal((await pg.query('SELECT 1 FROM phone_push_deliveries')).rows.length, 0)
})

test('Faculty is treated exactly like Student (D-02)', async () => {
  const { pg, fake, service, user } = await setup('Faculty')
  await releaseAnnouncement(pg, user.userId)
  assert.equal((await service.deliver(later(10))).sent, 1)
  assert.equal(fake.sends(FID), 1)
})

test('a lost race on the one-active-phone index is retried once and replaces the other phone cleanly', async () => {
  const { pg, pool } = await createPhonePushTestDatabase()
  const user = await seedPhoneUser(pg)
  let lost = false
  const racing = {
    ...pool,
    getConnection: async () => {
      const q = await pool.getConnection()
      return { ...q, execute: async (sql: string, values?: unknown[]) => {
        if (!lost && /^INSERT INTO phone_push_devices/.test(sql)) { lost = true; throw Object.assign(new Error('duplicate key'), { code: '23505' }) }
        return q.execute(sql, values)
      } }
    },
  } as typeof pool
  await createPhonePush(racing).register(identityOf(user), { id: FID })
  assert.equal(lost, true)
  assert.equal((await device(pg)).active, true)
})

// D-32: the push job uses the server's own rule (semesterAccessEnded): the account's latest semester ended or is past its scheduled end.
async function withEnrollment(on: boolean, work: () => Promise<void>) {
  const saved = process.env.ENROLLMENT_ROSTER_ENABLED
  if (on) process.env.ENROLLMENT_ROSTER_ENABLED = 'true'; else delete process.env.ENROLLMENT_ROSTER_ENABLED
  try { await work() } finally { if (saved === undefined) delete process.env.ENROLLMENT_ROSTER_ENABLED; else process.env.ENROLLMENT_ROSTER_ENABLED = saved }
}

for (const role of ['Student', 'Faculty']) {
  for (const [name, semester] of [['ended early', { endedNow: true }], ['past its scheduled end', { ends: '-1 hour' }]] as const) {
    test(`an Active ${role} whose semester ${name} gets no push and the phone is switched off (D-32)`, () => withEnrollment(true, async () => {
      const { pg, fake, service, user } = await setup(role)
      await seedSemester(pg, user, semester)
      await releaseAnnouncement(pg, user.userId)
      assert.equal((await service.deliver(later(10))).sent, 0)
      assert.equal(fake.sends(), 0)
      assert.equal((await device(pg)).active, false)
      assert.equal((await pg.query('SELECT 1 FROM phone_push_deliveries')).rows.length, 0, 'nothing was even queued')
    }))
  }
}

test('a student in a running semester still gets the push (D-32)', () => withEnrollment(true, async () => {
  const { pg, fake, service, user } = await setup()
  await seedSemester(pg, user)
  await releaseAnnouncement(pg, user.userId)
  assert.equal((await service.deliver(later(10))).sent, 1)
  assert.equal(fake.sends(FID), 1)
}))

test('only the latest semester of the account counts: an old ended one does not silence a running one (D-32)', () => withEnrollment(true, async () => {
  const { pg, fake, service, user } = await setup()
  await pg.query(`INSERT INTO enrollment_semesters(scheduled_end_at,started_at,ended_at) VALUES (now()-INTERVAL '100 days',now()-INTERVAL '200 days',now()-INTERVAL '100 days')`)
  await pg.query('INSERT INTO enrollment_semester_members(semester_id,account_id) SELECT max(semester_id),$1 FROM enrollment_semesters', [user.accountId])
  await seedSemester(pg, user)
  await releaseAnnouncement(pg, user.userId)
  assert.equal((await service.deliver(later(10))).sent, 1)
  assert.equal(fake.sends(FID), 1)
}))

test('with enrollment off an ended semester changes nothing, like semesterAccessEnded (D-32)', () => withEnrollment(false, async () => {
  const { pg, fake, service, user } = await setup()
  await seedSemester(pg, user, { endedNow: true })
  await releaseAnnouncement(pg, user.userId)
  assert.equal((await service.deliver(later(10))).sent, 1)
  assert.equal(fake.sends(FID), 1)
}))
