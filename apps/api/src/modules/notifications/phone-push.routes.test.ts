import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import request from 'supertest'
import { HttpError } from '../../core/http-error.ts'
import { createFcmSender } from './fcm-sender.ts'
import { createPhonePush, phonePushHandlers } from './phone-push.ts'
import { userNotificationsV1Router } from './notifications.routes.ts'
import { createPhonePushTestDatabase, fakeFcm, identityOf, releaseAnnouncement, seedPhoneUser, usePushEnv } from './phone-push.test.helper.ts'

usePushEnv()
const FID = 'fidroute_0001_abcdefgh'

async function setup(withSession = true, role = 'Student') {
  const { pg, pool } = await createPhonePushTestDatabase()
  const user = await seedPhoneUser(pg, { role })
  const service = createPhonePush(pool, createFcmSender({ transport: fakeFcm().transport }).send)
  const handlers = phonePushHandlers(service)
  const app = express()
  app.use(express.json())
  app.use((_req, res, next) => { res.locals.authenticatedUser = { ...identityOf(user), sessionId: withSession ? user.sessionId : undefined }; next() })
  app.get('/push/phone', handlers.status)
  app.put('/push/phone', handlers.register)
  app.delete('/push/phone', handlers.unregister)
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof HttpError) return res.status(error.status).json({ success: false, code: error.code })
    return res.status(500).json({ success: false })
  })
  return { pg, pool, user, service, app }
}
const phones = async (pg: Awaited<ReturnType<typeof setup>>['pg']) => (await pg.query<{ active: boolean }>('SELECT active FROM phone_push_devices ORDER BY device_id')).rows.map(r => r.active)

test('GET answers 200 available with a private, no-store reply when the switch and FCM config are set', async () => {
  const { app } = await setup()
  const ok = await request(app).get('/push/phone')
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.body, { success: true, data: { available: true } })
  assert.equal(ok.headers['cache-control'], 'private, no-store')
})

test('GET answers 503 PUSH_UNAVAILABLE without FCM config', async () => {
  const { app } = await setup()
  delete process.env.FCM_SERVICE_ACCOUNT_JSON
  const missing = await request(app).get('/push/phone')
  assert.equal(missing.status, 503); assert.equal(missing.body.code, 'PUSH_UNAVAILABLE')
})

test('GET answers 404 PHONE_PUSH_DISABLED with the switch off', async () => {
  const { app } = await setup()
  delete process.env.MOBILE_PUSH_ENABLED
  const off = await request(app).get('/push/phone')
  assert.equal(off.status, 404); assert.equal(off.body.code, 'PHONE_PUSH_DISABLED')
})

test('PUT answers 409 PHONE_PUSH_SESSION_REQUIRED without a session id', async () => {
  const { app } = await setup(false)
  const conflict = await request(app).put('/push/phone').send({ id: FID })
  assert.equal(conflict.status, 409); assert.equal(conflict.body.code, 'PHONE_PUSH_SESSION_REQUIRED')
})

test('PUT answers 422 PHONE_PUSH_ID_INVALID for a short id, an id with a space and a missing id', async () => {
  const { app } = await setup()
  for (const id of ['short', 'has a space in it', undefined]) {
    const bad = await request(app).put('/push/phone').send({ id })
    assert.equal(bad.status, 422, String(id)); assert.equal(bad.body.code, 'PHONE_PUSH_ID_INVALID')
  }
})

test('PUT answers 403 PUSH_ACCOUNT_UNAVAILABLE for an inactive account', async () => {
  const { app, pg, user } = await setup()
  await pg.query(`UPDATE accounts SET account_status='Inactive' WHERE account_id=$1`, [user.accountId])
  const inactive = await request(app).put('/push/phone').send({ id: FID })
  assert.equal(inactive.status, 403); assert.equal(inactive.body.code, 'PUSH_ACCOUNT_UNAVAILABLE')
})

test('PUT answers 200 for Student and Faculty, and 403 PHONE_PUSH_ROLE_NOT_ALLOWED for Librarian, Staff and Admin; GET and DELETE stay open to them (D-33)', async () => {
  for (const role of ['Student', 'Faculty']) {
    const { app, pg } = await setup(true, role)
    await request(app).put('/push/phone').send({ id: FID }).expect(200)
    assert.deepEqual(await phones(pg), [true], role)
  }
  for (const role of ['Librarian', 'Staff', 'Admin']) {
    const { app, pg } = await setup(true, role)
    const denied = await request(app).put('/push/phone').send({ id: FID })
    assert.equal(denied.status, 403, role); assert.equal(denied.body.code, 'PHONE_PUSH_ROLE_NOT_ALLOWED', role)
    assert.deepEqual(await phones(pg), [], role)
    await request(app).get('/push/phone').expect(200)
    await request(app).delete('/push/phone').expect(200)
  }
})

test('PUT answers 404 PHONE_PUSH_DISABLED with the switch off', async () => {
  const { app } = await setup()
  delete process.env.MOBILE_PUSH_ENABLED
  const off = await request(app).put('/push/phone').send({ id: FID })
  assert.equal(off.status, 404); assert.equal(off.body.code, 'PHONE_PUSH_DISABLED')
})

test('DELETE deactivates the caller phone and deletes its pending pushes, and a second DELETE is also 200', async () => {
  const { app, pg, user } = await setup()
  await request(app).put('/push/phone').send({ id: FID }).expect(200)
  const notice = await releaseAnnouncement(pg, user.userId)
  await pg.query(`INSERT INTO phone_push_deliveries(device_id,notification_id,category,next_attempt_at) SELECT device_id,$1,'announcement',now() FROM phone_push_devices`, [notice])
  const first = await request(app).delete('/push/phone')
  assert.equal(first.status, 200)
  assert.deepEqual(first.body, { success: true, data: { registered: false } })
  assert.deepEqual(await phones(pg), [false])
  assert.equal((await pg.query('SELECT 1 FROM phone_push_deliveries')).rows.length, 0)
  await request(app).delete('/push/phone').expect(200)
})

test('DELETE never touches another account phone, and with the switch off answers 404', async () => {
  const { app, pg, pool } = await setup()
  const other = await seedPhoneUser(pg)
  await createPhonePush(pool).register(identityOf(other), { id: 'fidother_0001_abcdefgh' })
  await request(app).delete('/push/phone').expect(200)
  assert.deepEqual(await phones(pg), [true])
  delete process.env.MOBILE_PUSH_ENABLED
  const off = await request(app).delete('/push/phone')
  assert.equal(off.status, 404); assert.equal(off.body.code, 'PHONE_PUSH_DISABLED')
})

test('the web routes still answer as before and /push/phone never falls through to /:id', async () => {
  const app = express()
  app.use(express.json())
  app.use((_req, res, next) => { res.locals.authenticatedUser = { accountId: 1, id: 1, schoolId: 'TEST0001', role: 'Student', authVersion: 1 }; next() })
  app.use('/api/v1/notifications', userNotificationsV1Router)
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(error instanceof HttpError ? error.status : 500).json({ success: false, code: error instanceof HttpError ? error.code : 'ERROR' }))
  const web = await request(app).get('/api/v1/notifications/push')
  assert.equal(web.status, 200)
  assert.deepEqual(Object.keys(web.body.data), ['publicKey'])
  // Switch off: the phone routes answer their own 404 code, not the web handlers or the inbox /:id route.
  delete process.env.MOBILE_PUSH_ENABLED
  for (const method of ['get', 'put', 'delete'] as const) {
    const phone = await request(app)[method]('/api/v1/notifications/push/phone').send({ id: FID })
    assert.equal(phone.status, 404, method); assert.equal(phone.body.code, 'PHONE_PUSH_DISABLED', method)
  }
})
