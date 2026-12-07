import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { env } from '../../config/env.js'
import { ACCESS_COOKIE, authenticateJwt } from '../auth/jwt-auth.middleware.ts'
import { createPrintingRefundRouters } from './printing.routes.ts'

function token(role: string, accountId = 1) {
  return jwt.sign({ accountId, schoolId: 'QA-REFUND-001', role, authVersion: 1 }, env.jwt.secret, {
    issuer: env.jwt.issuer,
    audience: env.jwt.audience,
    expiresIn: 60,
  })
}

const UUID = '00000000-0000-4000-8000-000000000099'

test('printing refund routes enforce RBAC (Staff 403), CSRF, PDF headers, and private proof headers', async () => {
  let completedId = ''
  const stubService = {
    borrowerRequestRefund: async () => ({ refundId: UUID, refundStatus: 'Requested' }),
    borrowerCancelRefund: async () => ({ refundId: UUID, refundStatus: 'Cancelled' }),
    librarianListRefunds: async () => ({ items: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 1 } }),
    librarianGetRefund: async () => ({ refundId: UUID, refundStatus: 'Requested', events: [] }),
    librarianInitiateRefund: async () => ({ refundId: UUID, refundStatus: 'Approved' }),
    librarianApproveRefund: async () => ({ refundId: UUID, refundStatus: 'Approved' }),
    librarianRejectRefund: async () => ({ refundId: UUID, refundStatus: 'Rejected' }),
    librarianCompleteRefund: async (_actor: unknown, id: unknown) => {
      completedId = String(id)
      return { refundId: completedId, refundStatus: 'Completed', refundNumber: 'RF-20261208-AABBCC' }
    },
    readRefundForPdf: async () => ({
      refundNumber: 'RF-20261208-AABBCC',
      requestId: 101,
      studentName: 'Student One',
      schoolId: '02000123456',
      fileName: 'doc.pdf',
      refundMethod: 'Cash' as const,
      refundAmountPhp: 25,
      reason: 'Cancelled before printing started.',
      recipientGcashName: null,
      recipientGcashMobileMasked: null,
      gcashRefundReference: null,
      completedBy: 'Librarian One',
      completedAt: '2026-12-08T02:00:00+08:00',
      completionNote: null,
    }),
    readRefundProofImage: async () => Buffer.from([137, 80, 78, 71]),
  }

  const { user, admin } = createPrintingRefundRouters(stubService as never)
  const app = express()
    .use(express.json())
    .use(authenticateJwt)
    .use('/printing', user)
    .use('/admin/printing', admin)
    .use((error: { status?: number; code?: string; message?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(error.status ?? 500).json({ success: false, code: error.code, message: error.message })
    })

  // Unauthenticated and Staff blocked on borrower routes
  assert.equal((await request(app).post('/printing/requests/101/refund-request').send({})).status, 401)
  assert.equal((await request(app).post('/printing/requests/101/refund-request').auth(token('Staff'), { type: 'bearer' }).send({})).status, 403)

  // Cookie write blocked without CSRF
  const csrfBlocked = await request(app)
    .post('/printing/requests/101/refund-request')
    .set('Cookie', `${ACCESS_COOKIE}=${token('Student')}`)
    .send({})
  assert.equal(csrfBlocked.status, 403)
  assert.equal(csrfBlocked.body.code, 'INVALID_CSRF_TOKEN')

  // Student can request, download PDF, and stream proof image with private headers
  const reqRes = await request(app).post('/printing/requests/101/refund-request').auth(token('Student'), { type: 'bearer' }).send({})
  assert.equal(reqRes.status, 201)
  const pdfRes = await request(app).get(`/printing/refunds/${UUID}/pdf`).auth(token('Student'), { type: 'bearer' })
  assert.equal(pdfRes.status, 200)
  assert.equal(pdfRes.headers['content-type'], 'application/pdf')
  assert.equal(pdfRes.headers['cache-control'], 'private, no-store')
  const imgRes = await request(app).get(`/printing/refunds/${UUID}/proof-image`).auth(token('Faculty'), { type: 'bearer' })
  assert.equal(imgRes.status, 200)
  assert.equal(imgRes.headers['cache-control'], 'private, no-store')
  assert.equal(imgRes.headers['x-content-type-options'], 'nosniff')

  // Staff receives 403 on ALL admin printing refund routes
  assert.equal((await request(app).get('/admin/printing/refunds').auth(token('Staff'), { type: 'bearer' })).status, 403)
  assert.equal((await request(app).post(`/admin/printing/refunds/${UUID}/approve`).auth(token('Staff'), { type: 'bearer' }).send({})).status, 403)
  assert.equal((await request(app).post(`/admin/printing/refunds/${UUID}/complete`).auth(token('Staff'), { type: 'bearer' }).send({})).status, 403)

  // Librarian succeeds on admin refund routes
  assert.equal((await request(app).get('/admin/printing/refunds').auth(token('Librarian'), { type: 'bearer' })).status, 200)
  const compRes = await request(app).post(`/admin/printing/refunds/${UUID}/complete`).auth(token('Librarian'), { type: 'bearer' }).send({})
  assert.equal(compRes.status, 200)
  assert.equal(completedId, UUID)
})
