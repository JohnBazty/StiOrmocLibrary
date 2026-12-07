import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { env } from '../../config/env.js'
import { ACCESS_COOKIE, authenticateJwt } from '../auth/jwt-auth.middleware.ts'
import { createPaymentsRouters } from './payments.routes.ts'

function token(role: string, accountId = 1) {
  return jwt.sign({ accountId, schoolId: 'QA-GCASH-001', role, authVersion: 1 }, env.jwt.secret, {
    issuer: env.jwt.issuer,
    audience: env.jwt.audience,
    expiresIn: 60,
  })
}

const UUID = '00000000-0000-4000-8000-000000000001'

test('GCash borrower and staff routes enforce roles, CSRF, Staff printing-only guard, and security headers', async () => {
  let verifiedId = ''
  let rejectedId = ''
  let configUpdated = false

  const gcashRecords = {
    options: async () => ({ kind: 'Printing', targetId: 101, paymentAllowed: true, feeCentavos: 0 }),
    checkReference: async (ref: unknown) => ({ valid: true, reference: String(ref), available: true, status: 'Available' }),
    submit: async () => ({ submissionId: UUID, reviewStatus: 'Pending' }),
    readSubmission: async () => ({ submissionId: UUID, reviewStatus: 'Pending' }),
    readReceiptImage: async () => Buffer.from([137, 80, 78, 71]),
    cancelSubmission: async () => ({ submissionId: UUID, reviewStatus: 'Cancelled' }),
    listAdminQueue: async () => ({ items: [], pagination: { page: 1, limit: 25, total: 0 } }),
    verifySubmission: async (_actor: unknown, id: unknown) => {
      verifiedId = String(id)
      return { submissionId: verifiedId, reviewStatus: 'Verified' }
    },
    rejectSubmission: async (_actor: unknown, id: unknown) => {
      rejectedId = String(id)
      return { submissionId: rejectedId, reviewStatus: 'Rejected' }
    },
  }
  const gcashConfig = {
    get: async () => ({ enabled: true, version: 1, account_name: 'STI Library', mobile_number: '09171234567', has_qr_image: true }),
    save: async () => ({ enabled: true, version: 2 }),
    updateConfig: async () => {
      configUpdated = true
      return { enabled: true, version: 2 }
    },
    uploadQr: async () => ({ enabled: true, version: 3, has_qr_image: true }),
    readQr: async () => Buffer.from([137, 80, 78, 71]),
  }

  const { user, admin } = createPaymentsRouters({} as never, undefined, undefined, gcashRecords as never, gcashConfig as never)
  const app = express()
    .use(express.json())
    .use(authenticateJwt)
    .use('/user', user)
    .use('/admin', admin)
    .use((error: { status?: number; code?: string; message?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(error.status ?? 500).json({ success: false, code: error.code, message: error.message })
    })

  // Borrower routes require Student/Faculty
  assert.equal((await request(app).get('/user/gcash-options?kind=Printing&targetId=101')).status, 401)
  assert.equal((await request(app).get('/user/gcash-options?kind=Printing&targetId=101').auth(token('Staff'), { type: 'bearer' })).status, 403)
  const opts = await request(app).get('/user/gcash-options?kind=Printing&targetId=101').auth(token('Student'), { type: 'bearer' })
  assert.equal(opts.status, 200)
  assert.equal(opts.headers['cache-control'], 'private, no-store')

  // QR stream has nosniff + private, no-store
  const qr = await request(app).get('/user/gcash-qr').auth(token('Faculty'), { type: 'bearer' })
  assert.equal(qr.status, 200)
  assert.equal(qr.headers['x-content-type-options'], 'nosniff')
  assert.equal(qr.headers['cache-control'], 'private, no-store')

  // Cookie write requires CSRF
  const csrfBlocked = await request(app)
    .post('/user/gcash-reference-check')
    .set('Cookie', `${ACCESS_COOKIE}=${token('Student')}`)
    .send({ gcashReference: '0012345678901' })
  assert.equal(csrfBlocked.status, 403)
  assert.equal(csrfBlocked.body.code, 'INVALID_CSRF_TOKEN')

  // Staff blocked on non-Printing queue kind and on Librarian config routes
  const staffFineQueue = await request(app).get('/admin/gcash-submissions?kind=Fine').auth(token('Staff'), { type: 'bearer' })
  assert.equal(staffFineQueue.status, 403)
  assert.equal(staffFineQueue.body.code, 'STAFF_PRINTING_PAYMENTS_ONLY')

  assert.equal((await request(app).put('/admin/configuration/gcash').auth(token('Staff'), { type: 'bearer' }).send({})).status, 403)
  assert.equal((await request(app).post('/admin/configuration/gcash/qr').auth(token('Staff'), { type: 'bearer' })).status, 403)

  // Librarian updates config
  const putCfg = await request(app).put('/admin/configuration/gcash').auth(token('Librarian'), { type: 'bearer' }).send({})
  assert.equal(putCfg.status, 200)
  assert.equal(configUpdated, true)

  // Staff can verify/reject/check-reference and stream receipt image
  const ver = await request(app).post(`/admin/${UUID}/verify`).auth(token('Staff'), { type: 'bearer' }).send({})
  assert.equal(ver.status, 200)
  assert.equal(verifiedId, UUID)

  const rej = await request(app).post(`/admin/${UUID}/reject`).auth(token('Staff'), { type: 'bearer' }).send({ reason: 'Blurry screenshot' })
  assert.equal(rej.status, 200)
  assert.equal(rejectedId, UUID)

  const img = await request(app).get(`/admin/${UUID}/receipt-image`).auth(token('Staff'), { type: 'bearer' })
  assert.equal(img.status, 200)
  assert.equal(img.headers['x-content-type-options'], 'nosniff')
  assert.equal(img.headers['cache-control'], 'private, no-store')
})
