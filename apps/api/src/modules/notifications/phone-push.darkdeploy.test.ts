import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import request from 'supertest'
import type { Pool } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { createJobHandlers } from '../job-runner/job-runner.jobs.ts'
import { createPhonePush, phonePushHandlers } from './phone-push.ts'
import { createPhonePushTestDatabase, identityOf, seedPhoneUser, usePushEnv } from './phone-push.test.helper.ts'

// D-25: the code can be deployed before migration 089. With MOBILE_PUSH_ENABLED unset the FCM settings alone must not switch anything on.
usePushEnv()

/** The database as it is before 089: the base tables exist, the phone_push tables do not. Every SQL text is recorded. */
async function setupWithoutMigration() {
  const { pg, pool } = await createPhonePushTestDatabase({ migrate: false })
  const user = await seedPhoneUser(pg)
  const seen: string[] = []
  const record = (execute: (sql: string, values?: unknown[]) => Promise<unknown>) => (sql: string, values?: unknown[]) => { seen.push(sql); return execute(sql, values) }
  const real = pool as unknown as { execute: (sql: string, values?: unknown[]) => Promise<unknown>; getConnection: () => Promise<{ execute: (sql: string, values?: unknown[]) => Promise<unknown> }> }
  const spy = {
    ...real,
    execute: record(real.execute), query: record(real.execute),
    getConnection: async () => { const connection = await real.getConnection(); return { ...connection, execute: record(connection.execute) } },
  } as unknown as Pool
  delete process.env.MOBILE_PUSH_ENABLED
  return { pg, pool: spy, user, seen }
}

test('without 089 and with the flag off the three phone routes answer 404 PHONE_PUSH_DISABLED and run no SQL', async () => {
  const { pool, user, seen } = await setupWithoutMigration()
  assert.ok(process.env.FCM_PROJECT_ID && process.env.FCM_SERVICE_ACCOUNT_JSON, 'the FCM settings are present, so only the flag gates')
  const handlers = phonePushHandlers(createPhonePush(pool))
  const app = express()
  app.use(express.json())
  app.use((_req, res, next) => { res.locals.authenticatedUser = identityOf(user); next() })
  app.get('/push/phone', handlers.status)
  app.put('/push/phone', handlers.register)
  app.delete('/push/phone', handlers.unregister)
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof HttpError) return res.status(error.status).json({ success: false, code: error.code })
    return res.status(500).json({ success: false })
  })
  const replies = [await request(app).get('/push/phone'), await request(app).put('/push/phone').send({ id: 'fiddark_0001_abcdefgh' }), await request(app).delete('/push/phone')]
  for (const reply of replies) { assert.equal(reply.status, 404); assert.equal(reply.body.code, 'PHONE_PUSH_DISABLED') }
  assert.deepEqual(seen.filter(sql => /phone_push/i.test(sql)), [])
})

test('without 089 and with the flag off the phone-push job returns configured:false without touching the database', async () => {
  const { pool, seen } = await setupWithoutMigration()
  const handlers = createJobHandlers(pool, () => new Date())
  assert.deepEqual(await handlers['phone-push']({ cursor: null }), { result: { sent: 0, retired: 0, failed: 0, held: 0, configured: false } })
  assert.deepEqual(seen, [])
})

test('the same database does reach the phone tables once the flag is on, so the proof above is not vacuous', async () => {
  const { pool, seen } = await setupWithoutMigration()
  process.env.MOBILE_PUSH_ENABLED = 'true'
  await assert.rejects(createJobHandlers(pool, () => new Date())['phone-push']({ cursor: null }))
  assert.ok(seen.some(sql => /phone_push/i.test(sql)))
})
