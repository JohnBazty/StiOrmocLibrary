import assert from 'node:assert/strict'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import test, { afterEach, beforeEach } from 'node:test'
import type { PGlite } from '@electric-sql/pglite'
import express from 'express'
import request from 'supertest'
import type { Pool } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { createFcmSender, httpsTransport, type FcmTransport } from './fcm-sender.ts'
import { createPhonePush, phonePushHandlers } from './phone-push.ts'
import { groupForSend, validPhonePushId } from './phone-push.rules.ts'
import { createPhonePushTestDatabase, daytime, insertNotice, seedPhoneUser } from './phone-push.test.helper.ts'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SEND_URL = 'https://fcm.googleapis.com/v1/projects/test-project/messages:send'
const FID = 'fidtest_0001_abcdefgh'
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })

const saved = { ...process.env }
beforeEach(() => {
  process.env.MOBILE_PUSH_ENABLED = 'true'
  process.env.FCM_PROJECT_ID = 'test-project'
  process.env.FCM_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'push-test@test-project.iam.gserviceaccount.com', private_key: privateKey })
})
afterEach(() => {
  for (const name of ['MOBILE_PUSH_ENABLED', 'FCM_PROJECT_ID', 'FCM_SERVICE_ACCOUNT_JSON']) {
    if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]
  }
})

type Call = { url: string; method: string; headers: Record<string, string>; body: string }
function fakeTransport(sendStatus = 200, sendBody = '{}') {
  const calls: Call[] = []
  const transport: FcmTransport = async (url, init) => {
    calls.push({ url, ...init })
    return url === TOKEN_URL ? { status: 200, body: JSON.stringify({ access_token: 'test-access', expires_in: 3600 }) } : { status: sendStatus, body: sendBody }
  }
  return { calls, transport }
}

const FIXED_NOW = new Date('2026-11-25T01:00:00Z')

async function setup(sendStatus = 200, sendBody = '{}') {
  const { pg, pool } = await createPhonePushTestDatabase()
  const user = await seedPhoneUser(pg)
  const fake = fakeTransport(sendStatus, sendBody)
  const service = createPhonePush(pool, createFcmSender({ transport: fake.transport, now: () => FIXED_NOW }).send)
  const app = express()
  app.use(express.json())
  app.use((_req, res, next) => { res.locals.authenticatedUser = { id: user.accountId, accountId: user.accountId, schoolId: user.schoolId, role: user.role, authVersion: user.authVersion, sessionId: user.sessionId }; next() })
  app.put('/push/phone', phonePushHandlers(service).register)
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof HttpError) return res.status(error.status).json({ success: false, code: error.code, message: error.message })
    return res.status(500).json({ success: false })
  })
  return { pg, pool, user, fake, service, app }
}

/** A timestamp (naive, session time zone) offset from the phone's registration time. */
async function afterRegistration(pg: PGlite, offset: string) {
  const r = await pg.query<{ t: string }>(`SELECT (registered_at + INTERVAL '${offset}')::timestamp::text AS t FROM phone_push_devices`)
  return r.rows[0].t
}
async function publishAnnouncement(pg: PGlite) {
  const r = await pg.query<{ announcement_id: number }>(`INSERT INTO announcements(announcement_status,published_at) VALUES ('Published',CURRENT_TIMESTAMP) RETURNING announcement_id`)
  return Number(r.rows[0].announcement_id)
}
const later = daytime

test('a registered phone gets one signed, data-only FCM request for a new announcement, once', async () => {
  const { pg, user, fake, service, app } = await setup()
  const put = await request(app).put('/push/phone').send({ id: FID })
  assert.equal(put.status, 200)
  assert.deepEqual(put.body, { success: true, data: { registered: true } })
  const device = (await pg.query<{ session_id: string; auth_version: number; active: boolean }>('SELECT * FROM phone_push_devices')).rows
  assert.equal(device.length, 1)
  assert.equal(device[0].session_id, user.sessionId); assert.equal(device[0].auth_version, user.authVersion); assert.equal(device[0].active, true)

  const announcementId = await publishAnnouncement(pg)
  await insertNotice(pg, { userId: user.userId, sourceType: 'Announcement', sourceId: announcementId, notificationTimestamp: await afterRegistration(pg, '1 minute'), deliveredAt: await afterRegistration(pg, '1 minute') })

  const result = await service.deliver(later(10))
  assert.deepEqual(result, { sent: 1, retired: 0, failed: 0, held: 0, configured: true })
  assert.equal(fake.calls.length, 2)

  const [token, send] = fake.calls
  assert.equal(token.url, TOKEN_URL)
  const form = new URLSearchParams(token.body)
  assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer')
  const [header, payload, signature] = String(form.get('assertion')).split('.')
  assert.ok(createVerify('RSA-SHA256').update(`${header}.${payload}`).verify(publicKey, signature, 'base64url'), 'signature verifies with the public half')
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()), { alg: 'RS256', typ: 'JWT' })
  const iat = Math.floor(FIXED_NOW.getTime() / 1000)
  assert.deepEqual(JSON.parse(Buffer.from(payload, 'base64url').toString()), {
    iss: 'push-test@test-project.iam.gserviceaccount.com', scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: TOKEN_URL, iat, exp: iat + 3600,
  })

  assert.equal(send.url, SEND_URL)
  assert.equal(send.headers.Authorization, 'Bearer test-access')
  assert.deepEqual(JSON.parse(send.body), { message: { fid: FID, data: { type: 'announcement', count: '1' }, android: { priority: 'HIGH', ttl: '21600s' } } })
  assert.equal(JSON.parse(send.body).message.notification, undefined)

  const rows = (await pg.query<{ state: string; category: string; accepted_at: string | null }>('SELECT state,category,accepted_at FROM phone_push_deliveries')).rows
  assert.deepEqual(rows.map(r => [r.state, r.category]), [['Accepted', 'announcement']])
  assert.ok(rows[0].accepted_at)

  assert.deepEqual(await service.deliver(later(13)), { sent: 0, retired: 0, failed: 0, held: 0, configured: true })
  assert.equal(fake.calls.length, 2, 'the second run sends nothing for the same notification')
})

test('with MOBILE_PUSH_ENABLED unset the route answers 404 and the job touches no database', async () => {
  const { app } = await setup()
  delete process.env.MOBILE_PUSH_ENABLED
  const put = await request(app).put('/push/phone').send({ id: FID })
  assert.equal(put.status, 404)
  assert.equal(put.body.code, 'PHONE_PUSH_DISABLED')
  const fake = fakeTransport()
  const result = await createPhonePush({} as Pool, createFcmSender({ transport: fake.transport }).send).deliver(new Date())
  assert.deepEqual(result, { sent: 0, retired: 0, failed: 0, held: 0, configured: false })
  assert.equal(fake.calls.length, 0)
})

test('migration applies twice, both tables have row level security and anon and authenticated hold no privilege', async () => {
  const { pg } = await createPhonePushTestDatabase({ applyTwice: true })
  const rls = await pg.query<{ relname: string; relrowsecurity: boolean }>(`SELECT relname,relrowsecurity FROM pg_class WHERE relname IN ('phone_push_devices','phone_push_deliveries') ORDER BY relname`)
  assert.deepEqual(rls.rows.map(r => [r.relname, r.relrowsecurity]), [['phone_push_deliveries', true], ['phone_push_devices', true]])
  for (const role of ['anon', 'authenticated']) {
    for (const table of ['phone_push_devices', 'phone_push_deliveries']) {
      const r = await pg.query<{ ok: boolean }>('SELECT has_table_privilege($1,$2,$3) AS ok', [role, table, 'SELECT'])
      assert.equal(r.rows[0].ok, false, `${role} on ${table}`)
    }
  }
})

test('migration 089 indexes session_id, and deleting an account removes its phone and that phone deliveries (D-34)', async () => {
  const { pg } = await createPhonePushTestDatabase({ applyTwice: true })
  const index = await pg.query(`SELECT 1 FROM pg_indexes WHERE indexname='phone_push_devices_session_idx' AND tablename='phone_push_devices'`)
  assert.equal(index.rows.length, 1)
  const user = await seedPhoneUser(pg)
  await pg.query('INSERT INTO phone_push_devices(account_id,fcm_id,session_id,auth_version) VALUES ($1,$2,$3,1)', [user.accountId, FID, user.sessionId])
  const notice = await insertNotice(pg, { userId: user.userId })
  await pg.query(`INSERT INTO phone_push_deliveries(device_id,notification_id,category) SELECT device_id,$1,'announcement' FROM phone_push_devices`, [notice])
  await pg.query('DELETE FROM library_login_sessions WHERE session_id=$1', [user.sessionId])
  await pg.query('DELETE FROM accounts WHERE account_id=$1', [user.accountId])
  assert.equal((await pg.query('SELECT 1 FROM phone_push_devices')).rows.length, 0)
  assert.equal((await pg.query('SELECT 1 FROM phone_push_deliveries')).rows.length, 0)
})

test('a notification created before the phone registered never pushes, even when released after registration (D-06)', async () => {
  const { pg, user, fake, service, app } = await setup()
  await request(app).put('/push/phone').send({ id: FID }).expect(200)
  const announcementId = await publishAnnouncement(pg)
  await insertNotice(pg, { userId: user.userId, sourceType: 'Announcement', sourceId: announcementId, notificationTimestamp: await afterRegistration(pg, '-1 minute'), deliveredAt: await afterRegistration(pg, '1 minute') })
  assert.equal((await service.deliver(later(10))).sent, 0)
  assert.equal(fake.calls.length, 0)
  assert.equal((await pg.query('SELECT 1 FROM phone_push_deliveries')).rows.length, 0)
})

test('rules: id shape and one combined push per kind, announcements never mixed in', () => {
  assert.equal(validPhonePushId(FID), true)
  for (const bad of ['', 'short', 'has space in it', 'x'.repeat(513), 12345678, null]) assert.equal(validPhonePushId(bad), false, String(bad))
  assert.deepEqual(groupForSend([]), [])
  assert.deepEqual(groupForSend(['due_soon', 'due_soon']), [{ type: 'due_soon', count: 2 }])
  assert.deepEqual(groupForSend(['due_soon', 'fine', 'announcement']), [{ type: 'updates', count: 2 }, { type: 'announcement', count: 1 }])
  assert.deepEqual(groupForSend(Array(1200).fill('overdue')), [{ type: 'overdue', count: 999 }])
})

test('the transport refuses any host but Google OAuth and FCM, before any network use', async () => {
  for (const url of ['https://evil.example/token', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x']) {
    await assert.rejects(httpsTransport(url, { method: 'POST', headers: {}, body: '' }), /Push service unavailable/, url)
  }
})

const fcmError = (status: string, code: number, errorCode?: string) =>
  JSON.stringify({ error: { code, status, details: errorCode ? [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode }] : [] } })

/** One registered phone with one released announcement, ready for deliver(). */
async function phoneWithAnnouncement(sendStatus: number, sendBody: string) {
  const ctx = await setup(sendStatus, sendBody)
  await request(ctx.app).put('/push/phone').send({ id: FID }).expect(200)
  const announcementId = await publishAnnouncement(ctx.pg)
  const when = await afterRegistration(ctx.pg, '1 minute')
  await insertNotice(ctx.pg, { userId: ctx.user.userId, sourceType: 'Announcement', sourceId: announcementId, notificationTimestamp: when, deliveredAt: when })
  return ctx
}

test('FCM 404 UNREGISTERED retires the phone and its delivery, and nothing is enqueued for it afterwards', async () => {
  const { pg, user, service } = await phoneWithAnnouncement(404, fcmError('NOT_FOUND', 404, 'UNREGISTERED'))
  assert.deepEqual(await service.deliver(later(10)), { sent: 0, retired: 1, failed: 0, held: 0, configured: true })
  assert.equal((await pg.query<{ active: boolean }>('SELECT active FROM phone_push_devices')).rows[0].active, false)
  assert.deepEqual((await pg.query<{ state: string }>('SELECT state FROM phone_push_deliveries')).rows.map(r => r.state), ['Retired'])
  const announcementId = await publishAnnouncement(pg)
  const when = await afterRegistration(pg, '2 minutes')
  await insertNotice(pg, { userId: user.userId, sourceType: 'Announcement', sourceId: announcementId, notificationTimestamp: when, deliveredAt: when })
  assert.equal((await service.deliver(later(20))).sent, 0)
  assert.equal((await pg.query('SELECT 1 FROM phone_push_deliveries')).rows.length, 1, 'no delivery row for the retired phone')
})

const states = async (pg: PGlite) => (await pg.query<{ state: string; attempts: number }>('SELECT state,attempts FROM phone_push_deliveries')).rows
const deviceActive = async (pg: PGlite) => (await pg.query<{ active: boolean }>('SELECT active FROM phone_push_devices')).rows[0].active

test('403 SENDER_ID_MISMATCH retires the phone like UNREGISTERED does', async () => {
  const { pg, service } = await phoneWithAnnouncement(403, fcmError('PERMISSION_DENIED', 403, 'SENDER_ID_MISMATCH'))
  assert.deepEqual(await service.deliver(later(10)), { sent: 0, retired: 1, failed: 0, held: 0, configured: true })
  assert.equal(await deviceActive(pg), false)
})

test('400 INVALID_ARGUMENT fails the delivery without retiring the phone (T-10-12)', async () => {
  const { pg, service } = await phoneWithAnnouncement(400, fcmError('INVALID_ARGUMENT', 400, 'INVALID_ARGUMENT'))
  assert.deepEqual(await service.deliver(later(10)), { sent: 0, retired: 0, failed: 1, held: 0, configured: true })
  assert.deepEqual(await states(pg), [{ state: 'Failed', attempts: 1 }])
  assert.equal(await deviceActive(pg), true)
})

test('404 NOT_FOUND without UNREGISTERED (a wrong project id) retries and never retires the phone (T-10-12)', async () => {
  const { pg, service } = await phoneWithAnnouncement(404, fcmError('NOT_FOUND', 404))
  assert.deepEqual(await service.deliver(later(10)), { sent: 0, retired: 0, failed: 1, held: 0, configured: true })
  assert.deepEqual(await states(pg), [{ state: 'Pending', attempts: 1 }])
  assert.equal(await deviceActive(pg), true)
})

test('429, 500 and 503 leave the delivery Pending with backoff, and the fifth failed attempt makes it Failed', async () => {
  for (const status of [429, 500, 503]) {
    const { pg, service } = await phoneWithAnnouncement(status, '{}')
    const first = later(10)
    assert.equal((await service.deliver(first)).failed, 1, String(status))
    assert.deepEqual(await states(pg), [{ state: 'Pending', attempts: 1 }], String(status))
    const next = (await pg.query<{ ok: boolean }>(`SELECT next_attempt_at>$1::timestamptz AS ok FROM phone_push_deliveries`, [first])).rows[0]
    assert.equal(next.ok, true, 'next attempt is after the failed run')
    for (let run = 2; run <= 5; run++) await service.deliver(later(10 + run * 60))
    assert.deepEqual(await states(pg), [{ state: 'Failed', attempts: 5 }], String(status))
    assert.equal(await deviceActive(pg), true)
  }
})

test('a send that throws is retried like a 503, and the result carries no secret', async () => {
  const { pg, pool, user, app } = await setup()
  await request(app).put('/push/phone').send({ id: FID }).expect(200)
  const announcementId = await publishAnnouncement(pg)
  const when = await afterRegistration(pg, '1 minute')
  await insertNotice(pg, { userId: user.userId, sourceType: 'Announcement', sourceId: announcementId, notificationTimestamp: when, deliveredAt: when })
  const result = await createPhonePush(pool, async () => { throw new Error(`reset ${FID} test-access ${privateKey}`) }).deliver(later(10))
  assert.deepEqual(result, { sent: 0, retired: 0, failed: 1, held: 0, configured: true })
  assert.deepEqual(await states(pg), [{ state: 'Pending', attempts: 1 }])
  for (const secret of [FID, 'test-access', 'PRIVATE KEY']) assert.ok(!JSON.stringify(result).includes(secret), `${secret} leaked`)
})

/** `count` registered phones, each with one released announcement. */
async function manyPhones(count: number, send: Parameters<typeof createPhonePush>[1]) {
  const { pg, pool } = await createPhonePushTestDatabase()
  for (let i = 0; i < count; i++) {
    const user = await seedPhoneUser(pg)
    await pg.query(`INSERT INTO phone_push_devices(account_id,fcm_id,session_id,auth_version) VALUES ($1,$2,$3,$4)`, [user.accountId, `fidmany_${String(i).padStart(5, '0')}_abcd`, user.sessionId, user.authVersion])
  }
  const announcementId = await publishAnnouncement(pg)
  await pg.query(`INSERT INTO notifications(user_id,message_title,message_body,trigger_type,source_type,source_id,notification_timestamp,delivered_at)
    SELECT a.user_id,'Test notice','Test body','Announcement','Announcement',$1,(now()+INTERVAL '1 minute')::timestamp,(now()+INTERVAL '1 minute')::timestamp FROM accounts a`, [announcementId])
  return { pg, pool }
}

test('a bad service-account key stops the run after the first failed token exchange: at most two token calls, every row Pending, no phone retired', async () => {
  const { pg, pool } = await manyPhones(20, async () => ({ code: 200 }))
  let tokenCalls = 0
  const transport: FcmTransport = async (url) => {
    await new Promise(resolve => setImmediate(resolve))
    if (url === TOKEN_URL) { tokenCalls++; return { status: 400, body: '{"error":"invalid_grant"}' } }
    return { status: 200, body: '{}' }
  }
  const service = createPhonePush(pool, createFcmSender({ transport, now: () => FIXED_NOW }).send)
  const result = await service.deliver(later(10))
  assert.ok(tokenCalls >= 1 && tokenCalls <= 2, `token endpoint called ${tokenCalls} times`)
  assert.equal(result.sent, 0); assert.equal(result.retired, 0)
  const rows = await states(pg)
  assert.equal(rows.length, 20)
  assert.ok(rows.every(row => row.state === 'Pending' && row.attempts === 1), JSON.stringify(rows))
  assert.equal(Number((await pg.query<{ n: number }>('SELECT count(*) AS n FROM phone_push_devices WHERE active')).rows[0].n), 20)
})

test('a run that crashes after claiming still counts the attempt, so the row stops being claimed after five and is Failed', async () => {
  const { pg, pool } = await manyPhones(1, async () => ({ code: 503 }))
  // Every result update fails, as if the process died right after claiming.
  const crashing = new Proxy(pool, { get: (target, key, receiver) => key === 'execute'
    ? (sql: string, params?: unknown[]) => { if (sql.includes('delivery_id=ANY')) throw new Error('crash'); return target.execute(sql, params as never) }
    : Reflect.get(target, key, receiver) })
  const service = createPhonePush(crashing)
  for (let run = 1; run <= 5; run++) {
    await assert.rejects(service.deliver(later(10 + run * 60)), /crash/)
    assert.deepEqual(await states(pg), [{ state: 'Pending', attempts: run }])
  }
  const sent: string[] = []
  const healthy = createPhonePush(pool, async id => { sent.push(id); return { code: 200 } })
  assert.equal((await healthy.deliver(later(10 + 6 * 60))).sent, 0)
  assert.deepEqual(sent, [])
  assert.deepEqual(await states(pg), [{ state: 'Failed', attempts: 5 }])
})
