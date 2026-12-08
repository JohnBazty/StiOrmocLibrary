import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { env } from '../../config/env.js'
import { ACCESS_COOKIE, authenticateJwt } from '../auth/jwt-auth.middleware.ts'
import { createPrintingRefundRouters } from '../printing/printing.routes.ts'
import { createPaymentsRouters } from './payments.routes.ts'

function token(role: string, accountId = 1) {
  return jwt.sign({ accountId, schoolId: 'QA-MOCK-001', role, authVersion: 1 }, env.jwt.secret, {
    issuer: env.jwt.issuer,
    audience: env.jwt.audience,
    expiresIn: 60,
  })
}

const UUID = '00000000-0000-4000-8000-000000000009'
const SUB_UUID = '00000000-0000-4000-8000-000000000010'
const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

test('Mock GCash borrower & admin refund routes enforce RBAC, CSRF, security headers, and ?download=1', async () => {
  const gcashRecords = {
    options: async () => ({
      kind: 'Printing',
      targetId: 101,
      paymentAllowed: true,
      feeCentavos: 0,
      receiver: {
        enabled: true,
        accountName: 'STI College Ormoc Library',
        checkoutMode: 'Both',
        mockAutoVerify: false,
        mockAcceptAnyCredentials: true,
      },
    }),
  }

  const mockGcash = {
    getDemoAccountsForClient: () => [],
    findPendingForAccount: async () => null,
    borrowerMockPay: async () => ({
      checkoutId: UUID,
      gcashReference: '9001234567890',
      amountPhp: 25,
      status: 'ReceiptGenerated',
      receiptImageUrl: `/api/v1/user/payments/mock-gcash/${UUID}/receipt-image`,
      receiptDownloadUrl: `/api/v1/user/payments/mock-gcash/${UUID}/receipt-image?download=1`,
    }),
    borrowerSendReceiptToAdmin: async () => ({
      checkout: { checkoutId: UUID, status: 'SentToAdmin', submissionId: SUB_UUID },
      submissionId: SUB_UUID,
    }),
    readReceiptImage: async () => PNG_BYTES,
    librarianMockPayRefund: async () => ({
      refundId: UUID,
      refundNumber: 'RF-20261208-ABC123',
      gcashRefundReference: '9009876543210',
      proofDownloadUrl: `/api/v1/admin/printing/refunds/${UUID}/proof-image?download=1`,
    }),
  }

  const refunds = {
    readRefundProofImage: async () => PNG_BYTES,
  }

  const { user: payUser } = createPaymentsRouters(
    {} as never,
    undefined,
    undefined,
    gcashRecords as never,
    undefined,
    undefined,
    mockGcash as never,
  )
  const { user: refundUser, admin: refundAdmin } = createPrintingRefundRouters(
    refunds as never,
    undefined,
    mockGcash as never,
  )

  const app = express()
    .use(express.json())
    .use(authenticateJwt)
    .use('/user/payments', payUser)
    .use('/user/printing', refundUser)
    .use('/admin/printing', refundAdmin)
    .use((error: { status?: number; code?: string; message?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(error.status ?? 500).json({ success: false, code: error.code, message: error.message })
    })

  // 1. gcash-options includes mock checkout fields
  const opts = await request(app)
    .get('/user/payments/gcash-options?kind=Printing&targetId=101')
    .auth(token('Student'), { type: 'bearer' })
  assert.equal(opts.status, 200)
  assert.equal(opts.body.data.checkoutMode, 'Both')
  assert.equal(opts.body.data.mockAutoVerify, false)
  assert.equal(opts.body.data.mockAcceptAnyCredentials, true)

  // 2. Borrower mock pay: blocks Staff (403), blocks cookie without CSRF (403), allows Student (201)
  assert.equal(
    (await request(app).post('/user/payments/mock-gcash/pay').auth(token('Staff'), { type: 'bearer' }).send({})).status,
    403,
  )
  const csrfBlocked = await request(app)
    .post('/user/payments/mock-gcash/pay')
    .set('Cookie', `${ACCESS_COOKIE}=${token('Student')}`)
    .send({})
  assert.equal(csrfBlocked.status, 403)
  assert.equal(csrfBlocked.body.code, 'INVALID_CSRF_TOKEN')

  const payRes = await request(app)
    .post('/user/payments/mock-gcash/pay')
    .auth(token('Student'), { type: 'bearer' })
    .send({ kind: 'Printing', targetId: 101, mobileNumber: '09171236315', pin: '1234', requestKey: UUID })
  assert.equal(payRes.status, 201)
  assert.equal(payRes.headers['cache-control'], 'private, no-store')
  assert.equal(payRes.body.data.checkoutId, UUID)

  // 3. Download receipt PNG sets attachment + nosniff + private, no-store
  const imgRes = await request(app)
    .get(`/user/payments/mock-gcash/${UUID}/receipt-image?download=1`)
    .auth(token('Student'), { type: 'bearer' })
  assert.equal(imgRes.status, 200)
  assert.equal(imgRes.headers['x-content-type-options'], 'nosniff')
  assert.equal(imgRes.headers['cache-control'], 'private, no-store')
  assert.match(String(imgRes.headers['content-disposition']), /^attachment; filename="mock-gcash-receipt-/)

  // 4. Send to Admin succeeds for Student
  const sendRes = await request(app)
    .post(`/user/payments/mock-gcash/${UUID}/send-to-admin`)
    .auth(token('Student'), { type: 'bearer' })
  assert.equal(sendRes.status, 201)
  assert.equal(sendRes.body.data.submissionId, SUB_UUID)

  // 5. Librarian mock refund payout: blocks Staff (403), allows Librarian (200)
  assert.equal(
    (await request(app).post(`/admin/printing/refunds/${UUID}/mock-gcash-complete`).auth(token('Staff'), { type: 'bearer' }).send({})).status,
    403,
  )
  const refRes = await request(app)
    .post(`/admin/printing/refunds/${UUID}/mock-gcash-complete`)
    .auth(token('Librarian'), { type: 'bearer' })
    .send({ mobileNumber: '09170000001', pin: '1234', requestKey: UUID })
  assert.equal(refRes.status, 200)
  assert.equal(refRes.body.data.refundNumber, 'RF-20261208-ABC123')

  // 6. Refund proof-image supports ?download=1 for both Borrower and Librarian
  const borrowerProof = await request(app)
    .get(`/user/printing/refunds/${UUID}/proof-image?download=1`)
    .auth(token('Student'), { type: 'bearer' })
  assert.equal(borrowerProof.status, 200)
  assert.match(String(borrowerProof.headers['content-disposition']), /^attachment; filename="gcash-refund-proof-/)

  const adminProof = await request(app)
    .get(`/admin/printing/refunds/${UUID}/proof-image?download=1`)
    .auth(token('Librarian'), { type: 'bearer' })
  assert.equal(adminProof.status, 200)
  assert.match(String(adminProof.headers['content-disposition']), /^attachment; filename="gcash-refund-proof-/)
})
