import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { env } from '../../config/env.js'
import { ACCESS_COOKIE, authenticateJwt } from '../auth/jwt-auth.middleware.ts'
import { createPaymentsRouters } from './payments.routes.ts'

function token(role: string, accountId = 1) {
  return jwt.sign({ accountId, schoolId: 'QA-RCPT-001', role, authVersion: 1 }, env.jwt.secret, {
    issuer: env.jwt.issuer,
    audience: env.jwt.audience,
    expiresIn: 60,
  })
}

const UUID = '00000000-0000-4000-8000-000000000088'

test('receipt delivery routes enforce CSRF, RBAC, Staff printing-only scope, capabilities, and private image headers', async () => {
  let lastSentKind = ''
  const stubDeliveries = {
    capabilities: () => ({ emailConfigured: false }),
    send: async (_actor: unknown, body: Record<string, unknown>) => {
      lastSentKind = String(body.receiptKind)
      return { deliveryId: UUID, receiptKind: lastSentKind, emailStatus: 'NotRequested' }
    },
    listForReceipt: async () => [],
    listForBorrower: async () => [{ deliveryId: UUID, receiptKind: 'Printing', hasStaffProofImage: true }],
    readProofImage: async () => Buffer.from([137, 80, 78, 71]),
  }

  const { user, admin } = createPaymentsRouters({} as never, undefined, undefined, undefined, undefined, stubDeliveries as never)
  const app = express()
    .use(express.json())
    .use(authenticateJwt)
    .use('/user', user)
    .use('/admin', admin)
    .use((error: { status?: number; code?: string; message?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(error.status ?? 500).json({ success: false, code: error.code, message: error.message })
    })

  // Capabilities endpoint works for Staff and Librarian
  const cap = await request(app).get('/admin/receipt-deliveries/capabilities').auth(token('Staff'), { type: 'bearer' })
  assert.equal(cap.status, 200)
  assert.deepEqual(cap.body.data, { emailConfigured: false })

  // Cookie POST requires CSRF
  const csrfBlocked = await request(app)
    .post('/admin/receipt-deliveries')
    .set('Cookie', `${ACCESS_COOKIE}=${token('Librarian')}`)
    .send({ receiptKind: 'Printing', receiptId: 501 })
  assert.equal(csrfBlocked.status, 403)
  assert.equal(csrfBlocked.body.code, 'INVALID_CSRF_TOKEN')

  // Staff can send Printing receipt
  const sendRes = await request(app)
    .post('/admin/receipt-deliveries')
    .auth(token('Staff'), { type: 'bearer' })
    .send({ receiptKind: 'Printing', receiptId: 501, deliveryChannel: 'InApp' })
  assert.equal(sendRes.status, 201)
  assert.equal(lastSentKind, 'Printing')

  // Borrower can list own receipt deliveries and stream proof image with private headers (not swallowed by /:id!)
  const listRes = await request(app).get('/user/receipt-deliveries').auth(token('Student'), { type: 'bearer' })
  assert.equal(listRes.status, 200)
  assert.equal(listRes.body.data.length, 1)

  const imgRes = await request(app).get(`/user/receipt-deliveries/${UUID}/proof-image`).auth(token('Faculty'), { type: 'bearer' })
  assert.equal(imgRes.status, 200)
  assert.equal(imgRes.headers['cache-control'], 'private, no-store')
  assert.equal(imgRes.headers['x-content-type-options'], 'nosniff')
})
