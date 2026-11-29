import assert from 'node:assert/strict'
import test from 'node:test'
import type { PGlite } from '@electric-sql/pglite'
import { createFcmSender } from './fcm-sender.ts'
import { createPhonePush } from './phone-push.ts'
import { PHONE_PUSH_BUDGET_MS, PHONE_PUSH_CATEGORY_SQL, PHONE_PUSH_CONCURRENCY, PHONE_PUSH_DEVICE_CAP, PHONE_PUSH_LOOKBACK_HOURS } from './phone-push.rules.ts'
import { createPhonePushTestDatabase, daytime, fakeFcm, identityOf, insertNotice, seedPhoneUser, usePushEnv } from './phone-push.test.helper.ts'
import { publishQueuedOverdueReminders } from './queued-overdue-reminders.ts'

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

// One shared database; every case gets its own user and phone so what pushes to whom is read per phone.
type Ctx = Awaited<ReturnType<typeof createContext>>
let ctxPromise: Promise<Ctx> | undefined
async function createContext() {
  const { pg, pool } = await createPhonePushTestDatabase()
  const fake = fakeFcm()
  const service = createPhonePush(pool, createFcmSender({ transport: fake.transport }).send)
  return { pg, pool, fake, service, seq: { n: 0 } }
}
const context = () => (ctxPromise ??= createContext())

type Phone = { userId: number; fid: string; pg: PGlite; ctx: Ctx }
async function phone(role = 'Student'): Promise<Phone> {
  const ctx = await context()
  const user = await seedPhoneUser(ctx.pg, { role })
  const fid = `fidelig_${String(++ctx.seq.n).padStart(4, '0')}_abcdefgh`
  await ctx.service.register(identityOf(user), { id: fid })
  return { userId: user.userId, fid, pg: ctx.pg, ctx }
}
/** A naive timestamp `offset` after this phone registered (negative offsets are before). */
async function afterRegistration(p: Phone, offset: string) {
  const r = await p.pg.query<{ t: string }>(`SELECT (registered_at + INTERVAL '${offset}')::timestamp::text AS t FROM phone_push_devices WHERE fcm_id=$1`, [p.fid])
  return r.rows[0].t
}
let key = 0
/** A released notification created one minute after registration; any field can be overridden. */
async function notice(p: Phone, fields: Partial<Parameters<typeof insertNotice>[1]>) {
  const when = await afterRegistration(p, '1 minute')
  return insertNotice(p.pg, { userId: p.userId, notificationTimestamp: when, deliveredAt: when, dedupeKey: `fixture:${++key}`, ...fields })
}
/** Run the job at a daytime hour and return everything this phone has been sent so far. */
async function pushesTo(p: Phone, minutes = 0) {
  await p.ctx.service.deliver(daytime(minutes))
  return p.ctx.fake.calls.filter(c => c.url.endsWith('messages:send') && JSON.parse(c.body).message.fid === p.fid).map(c => JSON.parse(c.body).message.data as { type: string; count: string })
}
/** An announcement row; `extra` is one more column assignment such as "archived_at=CURRENT_TIMESTAMP". */
async function announcement(p: Phone, status = 'Published', extra?: [column: string, value: string]) {
  const r = await p.pg.query<{ announcement_id: number }>(
    `INSERT INTO announcements(announcement_status,published_at${extra ? `,${extra[0]}` : ''}) VALUES ($1,CURRENT_TIMESTAMP${extra ? `,${extra[1]}` : ''}) RETURNING announcement_id`, [status])
  return Number(r.rows[0].announcement_id)
}

test('a published announcement pushes; an archived, draft or expired one never does (D-07)', async () => {
  const p = await phone()
  await notice(p, { sourceType: 'Announcement', sourceId: await announcement(p) })
  await notice(p, { sourceType: 'Announcement', sourceId: await announcement(p, 'Published', ['archived_at', 'CURRENT_TIMESTAMP']) })
  await notice(p, { sourceType: 'Announcement', sourceId: await announcement(p, 'Draft') })
  await notice(p, { sourceType: 'Announcement', sourceId: await announcement(p, 'Published', ['expires_at', `CURRENT_TIMESTAMP-INTERVAL '1 hour'`]) })
  assert.deepEqual(await pushesTo(p), [{ type: 'announcement', count: '1' }])
})

test('reservation ready pushes for the book-request key, with or without the copy suffix', async () => {
  const p = await phone()
  for (const dedupeKey of ['book-request:7:ready_for_pickup', 'book-request:8:ready_for_pickup:copy:3']) await notice(p, { triggerType: 'Reservation Arrival', sourceType: 'Reservation', dedupeKey })
  assert.deepEqual(await pushesTo(p), [{ type: 'reservation_ready', count: '2' }])
})

test('other reservation statuses, the legacy reservation: row and the staff copy stay in-app only', async () => {
  const p = await phone()
  for (const dedupeKey of ['book-request:7:approved', 'book-request:7:received', 'book-request:7:claimed', 'book-request:7:expired', 'reservation:7:ready_for_pickup', 'staff:book-request:7:ready_for_pickup'])
    await notice(p, { triggerType: 'Reservation Arrival', sourceType: 'Reservation', dedupeKey })
  assert.deepEqual(await pushesTo(p), [])
})

test('due soon pushes for 12 h, 1 h and renewed-loan reminders', async () => {
  const p = await phone()
  for (const dedupeKey of ['loan:3:due-12h', 'loan:3:due-1h', 'loan:3:renewal:1:due-12h']) await notice(p, { triggerType: 'Due Date', sourceType: 'Borrow Transaction', dedupeKey })
  assert.deepEqual(await pushesTo(p), [{ type: 'due_soon', count: '3' }])
})

test('Due Date rows for a confirmed borrow or an approved renewal stay in-app only', async () => {
  const p = await phone()
  for (const dedupeKey of ['loan:3:borrowed', 'loan:3:renewal:1:approved:9']) await notice(p, { triggerType: 'Due Date', sourceType: 'Borrow Transaction', dedupeKey })
  assert.deepEqual(await pushesTo(p), [])
})

test('a released overdue row pushes; a queued one (scheduled_for infinity, delivered_at NULL) waits', async () => {
  const p = await phone()
  await notice(p, { triggerType: 'Overdue Penalty', sourceType: 'Borrow Transaction', dedupeKey: 'loan:4:overdue' })
  await notice(p, { triggerType: 'Overdue Penalty', sourceType: 'Borrow Transaction', dedupeKey: 'loan:5:overdue', deliveredAt: null, scheduledFor: 'infinity' })
  assert.deepEqual(await pushesTo(p), [{ type: 'overdue', count: '1' }])
})

/** A queued desk reminder for a really overdue loan, created `offset` after the phone registered, then released by the real job code. */
async function queuedOverdueReleased(offset: string) {
  const p = await phone()
  const loan = await p.pg.query<{ transaction_id: number }>(`INSERT INTO borrow_transactions(user_id,due_at) VALUES ($1,CURRENT_TIMESTAMP-INTERVAL '2 days') RETURNING transaction_id`, [p.userId])
  const tx = Number(loan.rows[0].transaction_id)
  await insertNotice(p.pg, { userId: p.userId, triggerType: 'Overdue Penalty', sourceType: 'Borrow Transaction', sourceId: tx, dedupeKey: `loan:${tx}:overdue`, notificationTimestamp: await afterRegistration(p, offset), deliveredAt: null, scheduledFor: 'infinity' })
  assert.deepEqual(await pushesTo(p), [], 'nothing before release')
  assert.equal(await publishQueuedOverdueReminders(p.ctx.pool), 1)
  return p
}
test('a queued overdue reminder created after registration pushes once the desk releases it (D-06)', async () => {
  const p = await queuedOverdueReleased('1 minute')
  assert.deepEqual(await pushesTo(p), [{ type: 'overdue', count: '1' }])
})
test('a queued overdue reminder created before registration never pushes, even released after it (D-06)', async () => {
  const p = await queuedOverdueReleased('-1 minute')
  assert.deepEqual(await pushesTo(p), [])
})

/** A violation notice with the dedupe key the conduct service writes, and the incident row behind it. */
async function violation(p: Phone, { action, fined, voided = false }: { action: string; fined: boolean; voided?: boolean }) {
  const incident = await p.pg.query<{ incident_id: number }>(
    `INSERT INTO conduct_incidents(user_id,action,fine_id,voided_at) VALUES ($1,$2,$3,${voided ? 'now()' : 'NULL'}) RETURNING incident_id`, [p.userId, action, fined ? 1000 + ++key : null])
  await notice(p, { triggerType: 'Fine', sourceType: 'Fine', dedupeKey: `conduct:${incident.rows[0].incident_id}:recorded` })
}
test('a violation that carries a fine pushes "fine" (D-27)', async () => {
  const p = await phone()
  await violation(p, { action: 'Fine issued', fined: true })
  assert.deepEqual(await pushesTo(p), [{ type: 'fine', count: '1' }])
})
test('a warning with no fine, and a voided record, stay in-app only (D-27)', async () => {
  const p = await phone()
  await violation(p, { action: 'Warning 2', fined: false })
  await violation(p, { action: 'Fine issued', fined: true, voided: true })
  assert.deepEqual(await pushesTo(p), [])
})
test('fine receipts, fine adjustments and lost-book charges stay in-app only', async () => {
  const p = await phone()
  await notice(p, { triggerType: 'Fine', sourceType: 'Fine Receipt', dedupeKey: 'fine-receipt:5:issued' })
  await notice(p, { triggerType: 'Fine', sourceType: 'Fine', dedupeKey: 'fine:5:adjustment:1764000000000' })
  await notice(p, { triggerType: 'Lost Book', sourceType: 'Lost Book Report', dedupeKey: 'lost-report:5:confirmed' })
  assert.deepEqual(await pushesTo(p), [])
})

/** The clearance row notifyClearanceChange writes: one per override and event; the status is only in the body. */
const clearance = (p: Phone, dedupeKey: string, status = 'Cleared') =>
  notice(p, { triggerType: 'Clearance', sourceType: 'Clearance Override', dedupeKey, body: `Your clearance status is now ${status}.` })
test('a granted Cleared override pushes one clearance push, and a second run sends nothing more (D-01)', async () => {
  const p = await phone()
  await clearance(p, 'clearance-override:4:granted')
  assert.deepEqual(await pushesTo(p), [{ type: 'clearance', count: '1' }])
  assert.deepEqual(await pushesTo(p), [{ type: 'clearance', count: '1' }], 'still only the first push')
})
test('a granted Not Cleared override pushes one clearance push that carries no status text (D-01)', async () => {
  const p = await phone()
  await clearance(p, 'clearance-override:5:granted', 'Not Cleared')
  assert.deepEqual(await pushesTo(p), [{ type: 'clearance', count: '1' }])
  const sent = p.ctx.fake.calls.filter(c => c.url.endsWith('messages:send') && JSON.parse(c.body).message.fid === p.fid)
  assert.ok(!sent.some(c => c.body.includes('Cleared')))
})
test('a revoked override pushes one clearance push', async () => {
  const p = await phone()
  await clearance(p, 'clearance-override:4:revoked')
  assert.deepEqual(await pushesTo(p), [{ type: 'clearance', count: '1' }])
})
test('the staff clearance copy and an unknown clearance event push nothing (T-10-48)', async () => {
  const p = await phone()
  await clearance(p, 'staff:clearance-override:4:granted')
  await clearance(p, 'clearance-override:4:expired')
  assert.deepEqual(await pushesTo(p), [])
})

test('print ready for pickup pushes; other print statuses and the staff copy stay in-app only', async () => {
  const p = await phone()
  await notice(p, { triggerType: 'Printing Update', sourceType: 'Print Request', dedupeKey: 'print:5:ready-for-pickup' })
  for (const status of ['submitted', 'printing', 'completed', 'cancelled']) await notice(p, { triggerType: 'Printing Update', sourceType: 'Print Request', dedupeKey: `print:6:${status}` })
  await notice(p, { triggerType: 'Printing Update', sourceType: 'Print Request', dedupeKey: 'staff:print:5:ready-for-pickup' })
  assert.deepEqual(await pushesTo(p), [{ type: 'print_ready', count: '1' }])
})

test('attendance, returns, system, collection review, library schedule and circulation case rows stay in-app only', async () => {
  const p = await phone()
  for (const triggerType of ['Attendance', 'Return', 'System', 'Collection Review', 'Library Schedule', 'Circulation Case']) await notice(p, { triggerType })
  assert.deepEqual(await pushesTo(p), [])
})

test('a Faculty account receives the same pushes as a Student (D-02)', async () => {
  const p = await phone('Faculty')
  await notice(p, { triggerType: 'Due Date', dedupeKey: 'loan:9:due-1h' })
  assert.deepEqual(await pushesTo(p), [{ type: 'due_soon', count: '1' }])
})

test('a notification created before registered_at never pushes; one after does (D-06)', async () => {
  const p = await phone()
  await notice(p, { triggerType: 'Due Date', dedupeKey: 'loan:1:due-1h', notificationTimestamp: await afterRegistration(p, '-1 second') })
  assert.deepEqual(await pushesTo(p), [])
  await notice(p, { triggerType: 'Due Date', dedupeKey: 'loan:2:due-1h', notificationTimestamp: await afterRegistration(p, '1 second') })
  assert.deepEqual(await pushesTo(p), [{ type: 'due_soon', count: '1' }])
})

test('the registration comparison holds when the database session runs in Asia/Manila (D-06)', async () => {
  const p = await phone()
  await p.pg.exec(`SET TIME ZONE 'Asia/Manila'`)
  try {
    await notice(p, { triggerType: 'Due Date', dedupeKey: 'loan:1:due-1h', notificationTimestamp: await afterRegistration(p, '-1 second') })
    assert.deepEqual(await pushesTo(p), [])
    await notice(p, { triggerType: 'Due Date', dedupeKey: 'loan:2:due-1h', notificationTimestamp: await afterRegistration(p, '1 second') })
    assert.deepEqual(await pushesTo(p), [{ type: 'due_soon', count: '1' }])
  } finally { await p.pg.exec('SET TIME ZONE UTC') }
})

test('a notification released more than PHONE_PUSH_LOOKBACK_HOURS before the run never pushes', async () => {
  const p = await phone()
  await notice(p, { triggerType: 'Due Date', dedupeKey: 'loan:1:due-1h' })
  assert.deepEqual(await pushesTo(p, PHONE_PUSH_LOOKBACK_HOURS * 60 + 5), [])
})

test('the category SQL names every D-01 pair and has no question mark', () => {
  for (const needle of ['fine_id IS NOT NULL', 'voided_at IS NULL', 'ready_for_pickup', 'due-12h', 'due-1h', 'ready-for-pickup', 'Clearance Override', 'clearance-override:%:granted', 'clearance-override:%:revoked'])
    assert.ok(PHONE_PUSH_CATEGORY_SQL.includes(needle), needle)
  assert.ok(!PHONE_PUSH_CATEGORY_SQL.includes('?'), 'the SQL layer reads every question mark as a placeholder')
})

// The 7 AM wave: caps on phones per run, sends in flight and time spent.
/** A database with `count` phones, each owning one announcement released a minute after registration. */
async function phonesWithAnnouncement(count: number, send: (id: string, payload: { type: string; count: number }) => Promise<{ code: number }>) {
  const { pg, pool } = await createPhonePushTestDatabase()
  for (let i = 0; i < count; i++) {
    const user = await seedPhoneUser(pg)
    await pg.query(`INSERT INTO phone_push_devices(account_id,fcm_id,session_id,auth_version) VALUES ($1,$2,$3,$4)`, [user.accountId, `fidwave_${String(i).padStart(5, '0')}_abcd`, user.sessionId, user.authVersion])
  }
  const announcementId = Number((await pg.query<{ announcement_id: number }>(`INSERT INTO announcements(announcement_status,published_at) VALUES ('Published',CURRENT_TIMESTAMP) RETURNING announcement_id`)).rows[0].announcement_id)
  await pg.query(`INSERT INTO notifications(user_id,message_title,message_body,trigger_type,source_type,source_id,notification_timestamp,delivered_at)
    SELECT a.user_id,'Test notice','Test body','Announcement','Announcement',$1,(now()+INTERVAL '1 minute')::timestamp,(now()+INTERVAL '1 minute')::timestamp FROM accounts a`, [announcementId])
  return { pg, service: createPhonePush(pool, send) }
}
const accepted = async (pg: PGlite) => Number((await pg.query<{ n: number }>(`SELECT count(*) AS n FROM phone_push_deliveries WHERE state='Accepted'`)).rows[0].n)

test('one run sends to at most PHONE_PUSH_DEVICE_CAP phones and the next run takes the rest', async () => {
  const { pg, service } = await phonesWithAnnouncement(PHONE_PUSH_DEVICE_CAP + 5, async () => ({ code: 200 }))
  const first = await service.deliver(daytime())
  assert.equal(first.sent, PHONE_PUSH_DEVICE_CAP)
  assert.equal(await accepted(pg), PHONE_PUSH_DEVICE_CAP)
  const second = await service.deliver(daytime())
  assert.equal(second.sent, 5)
  assert.equal(await accepted(pg), PHONE_PUSH_DEVICE_CAP + 5)
})

test('never more than PHONE_PUSH_CONCURRENCY sends are in flight', async () => {
  let inFlight = 0, peak = 0
  const { service } = await phonesWithAnnouncement(PHONE_PUSH_CONCURRENCY * 3, async () => {
    peak = Math.max(peak, ++inFlight)
    await new Promise(resolve => setTimeout(resolve, 5))
    inFlight--
    return { code: 200 }
  })
  assert.equal((await service.deliver(daytime())).sent, PHONE_PUSH_CONCURRENCY * 3)
  assert.equal(peak, PHONE_PUSH_CONCURRENCY)
})

test('once the time budget is spent no new send starts, and the unsent rows are due again at once', async () => {
  let started = 0
  const { pg, service } = await phonesWithAnnouncement(12, async () => { started++; return { code: 200 } })
  const now = daytime()
  const result = await service.deliver(now, () => (started >= 3 ? PHONE_PUSH_BUDGET_MS + 1 : 0))
  assert.equal(result.sent, 3)
  const waiting = await pg.query<{ n: number }>(`SELECT count(*) AS n FROM phone_push_deliveries WHERE state='Pending' AND next_attempt_at=$1::timestamptz`, [now])
  assert.equal(Number(waiting.rows[0].n), 9, 'not the two-minute claim bump')
  const next = await service.deliver(daytime())
  assert.equal(next.sent, 9)
  assert.equal(await accepted(pg), 12)
})

test('a phone with a fine and two announcements gets exactly two sends in one run (D-29)', async () => {
  const p = await phone()
  await violation(p, { action: 'Fine issued', fined: true })
  const announcementId = await announcement(p)
  await notice(p, { sourceType: 'Announcement', sourceId: announcementId })
  await notice(p, { sourceType: 'Announcement', sourceId: announcementId })
  const sent = await pushesTo(p)
  assert.deepEqual([...sent].sort((a, b) => a.type.localeCompare(b.type)), [{ type: 'announcement', count: '2' }, { type: 'fine', count: '1' }])
  const states = await p.pg.query<{ state: string }>(`SELECT DISTINCT p.state FROM phone_push_deliveries p JOIN phone_push_devices d USING (device_id) WHERE d.fcm_id=$1`, [p.fid])
  assert.deepEqual(states.rows.map(r => r.state), ['Accepted'])
})
