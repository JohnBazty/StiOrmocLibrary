import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { env } from '../../config/env.js'
import { HttpError } from '../../core/http-error.ts'
import { ACCESS_COOKIE, authenticateJwt } from '../auth/jwt-auth.middleware.ts'
import { createLostBookSettingsRouters } from './clearance.routes.ts'

function token(role: string, accountId = 10) {
  return jwt.sign({ accountId, schoolId: 'QA-LOST-001', role, authVersion: 1 }, env.jwt.secret, {
    issuer: env.jwt.issuer,
    audience: env.jwt.audience,
    expiresIn: 60,
  })
}

function makeApp() {
  const app = express()
  app.use(express.json())
  const routers = createLostBookSettingsRouters({
    getAdminSettings: async () => ({ settings: { version: 1, allowReplaceCopy: true, allowPayBookPrice: true }, history: [] }),
    updateAdminSettings: async (_actor: unknown, body: unknown) => ({ settings: { ...(body as object), version: 2 }, history: [] }),
    getBorrowerPolicy: async () => ({ allowReplaceCopy: true, allowPayBookPrice: true }),
  } as never)
  app.use('/api/v1/clearance', authenticateJwt, routers.userLostBookPolicyRouter)
  app.use('/api/v1/admin/clearance', authenticateJwt, routers.adminLostBookSettingsRouter)
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ success: false, code: error.code, message: error.message })
      return
    }
    res.status(500).json({ success: false, message: 'Unexpected error' })
  })
  return app
}

test('admin lost-book-settings routes allow Librarian, enforce CSRF on cookies, and forbid Staff', async () => {
  const app = makeApp()
  const librarianToken = token('Librarian', 10)
  const staffToken = token('Staff', 20)

  const getRes = await request(app)
    .get('/api/v1/admin/clearance/lost-book-settings')
    .set('Authorization', `Bearer ${librarianToken}`)
  assert.equal(getRes.status, 200)
  assert.equal(getRes.body.success, true)
  assert.equal(getRes.body.data.settings.version, 1)

  const putRes = await request(app)
    .put('/api/v1/admin/clearance/lost-book-settings')
    .set('Authorization', `Bearer ${librarianToken}`)
    .send({ version: 1 })
  assert.equal(putRes.status, 200)
  assert.equal(putRes.body.data.settings.version, 2)

  // Cookie write without CSRF token is rejected with 403
  const csrfFail = await request(app)
    .put('/api/v1/admin/clearance/lost-book-settings')
    .set('Cookie', `${ACCESS_COOKIE}=${librarianToken}`)
    .send({ version: 1 })
  assert.equal(csrfFail.status, 403)

  const staffGet = await request(app)
    .get('/api/v1/admin/clearance/lost-book-settings')
    .set('Authorization', `Bearer ${staffToken}`)
  assert.equal(staffGet.status, 403)

  const staffPut = await request(app)
    .put('/api/v1/admin/clearance/lost-book-settings')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({ version: 1 })
  assert.equal(staffPut.status, 403)
})

test('borrower lost-book-policy route serves Student and Faculty', async () => {
  const app = makeApp()
  for (const role of ['Student', 'Faculty']) {
    const res = await request(app)
      .get('/api/v1/clearance/lost-book-policy')
      .set('Authorization', `Bearer ${token(role, 30)}`)
    assert.equal(res.status, 200)
    assert.equal(res.body.data.allowReplaceCopy, true)
    assert.equal(res.body.data.allowPayBookPrice, true)
  }
})
