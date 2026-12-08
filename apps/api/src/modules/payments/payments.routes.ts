import { gcashAvailability, type createGcashAvailability } from './gcash-availability.ts'
import { gcashRecordsService, type createGcashRecordsService } from './gcash-records.service.ts'
import { mockGcashService, type createMockGcashService } from './mock-gcash.service.ts'
import { receiptDeliveryService, type createReceiptDeliveryService } from './receipt-delivery.service.ts'
import express, { Router, type NextFunction, type Request, type Response } from 'express'
import { rateLimit } from 'express-rate-limit'
import multer from 'multer'
import { HttpError } from '../../core/http-error.ts'
import { MAX_PAYMENT_PROOF_BYTES } from '../printing/payment-proof.storage.ts'
import { requireCsrfForStateChanges } from '../auth/auth.middleware.js'
import { requireJwtRoles, requireLibraryPermission } from '../auth/jwt-auth.middleware.ts'
import { createPaymentsController } from './payments.controller.ts'
import { paymentsService, type createPaymentsService } from './payments.service.ts'
import { paymentGatewayService, type createPaymentGatewayService } from './payments.gateway.ts'
import { paymentOperations, type createPaymentOperations } from './payments.operations.ts'
import { localPaymentPreview } from './payments.preview.ts'

const gcashUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PAYMENT_PROOF_BYTES, files: 1, fields: 8, fieldSize: 2048 },
  fileFilter: (_request, file, done) => {
    if (!['image/png', 'image/jpeg'].includes(file.mimetype)) {
      return done(new HttpError(422, 'PAYMENT_PROOF_INVALID', 'Choose a PNG or JPEG image.'))
    }
    done(null, true)
  },
})

function singleImageUpload(field: string) {
  return (request: Request, response: Response, next: NextFunction) => {
    gcashUpload.single(field)(request, response, error => {
      if (error instanceof multer.MulterError) {
        return next(
          new HttpError(
            422,
            error.code === 'LIMIT_FILE_SIZE' ? 'PAYMENT_PROOF_TOO_LARGE' : 'PAYMENT_PROOF_INVALID',
            error.code === 'LIMIT_FILE_SIZE' ? 'The image must not exceed 3 MB.' : 'Choose one PNG or JPEG image.',
          ),
        )
      }
      return error ? next(error) : next()
    })
  }
}

function actorOf(response: Response) {
  const user = response.locals.authenticatedUser
  return { accountId: user?.accountId ?? user?.id, role: user?.role }
}

function sendPrivateImage(response: Response, image: Buffer, downloadFilename?: string) {
  response
    .status(200)
    .set('Content-Type', 'image/png')
    .set('Cache-Control', 'private, no-store')
    .set('X-Content-Type-Options', 'nosniff')
  if (downloadFilename) {
    response.set('Content-Disposition', `attachment; filename="${downloadFilename}"`)
  }
  response.send(image)
}

function staffPrintingOnlyGuard(request: Request, response: Response, next: NextFunction) {
  if (response.locals.authenticatedUser?.role === 'Staff') {
    const requestedKind = typeof request.query.kind === 'string' ? request.query.kind.trim() : ''
    if (requestedKind && requestedKind !== 'Printing') {
      response.status(403).json({ success: false, code: 'STAFF_PRINTING_PAYMENTS_ONLY', message: 'Staff may view only printing payments.' })
      return
    }
    request.query.kind = 'Printing'
  }
  next()
}

export function createPaymentsRouters(
  service: ReturnType<typeof createPaymentsService> = paymentsService,
  gateway: ReturnType<typeof createPaymentGatewayService> | undefined = service === paymentsService ? paymentGatewayService : undefined,
  operations: ReturnType<typeof createPaymentOperations> = paymentOperations,
  gcashRecords: ReturnType<typeof createGcashRecordsService> = gcashRecordsService,
  gcashConfig: ReturnType<typeof createGcashAvailability> = gcashAvailability,
  receiptDelivery: ReturnType<typeof createReceiptDeliveryService> = receiptDeliveryService,
  mockGcash: ReturnType<typeof createMockGcashService> = mockGcashService,
) {
  const controller = createPaymentsController(service, gateway, operations)
  const user = Router(), admin = Router()
  const writes = rateLimit({
    windowMs: 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
    keyGenerator: (_request, response) => String(response.locals.authenticatedUser?.accountId ?? 'unknown'),
    message: { success: false, code: 'PAYMENT_RATE_LIMIT', message: 'Wait a moment before reviewing another payment.' },
  })
  const mockGcashWrites = rateLimit({
    windowMs: 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
    keyGenerator: (_request, response) => String(response.locals.authenticatedUser?.accountId ?? 'unknown'),
    message: { success: false, code: 'MOCK_GCASH_RATE_LIMIT', message: 'Please wait a moment before trying another mock GCash payment.' },
  })
  const receiptUpload = singleImageUpload('receipt')
  const qrUpload = singleImageUpload('qr')
  const proofUpload = singleImageUpload('proof')

  user.use(requireJwtRoles('Student', 'Faculty'), requireCsrfForStateChanges)
  user.get('/', controller.userList)
  user.get('/transactions', controller.transactions)
  user.get('/options', controller.options)
  user.get('/gcash-options', (request, response, next) => {
    const actor = actorOf(response)
    void gcashRecords.options(actor, request.query as Record<string, unknown>)
      .then(async data => {
        const checkoutMode = data.receiver?.checkoutMode ?? 'Both'
        const mockAutoVerify = data.receiver?.mockAutoVerify === true
        const mockAcceptAnyCredentials = data.receiver?.mockAcceptAnyCredentials !== false
        const pendingMockCheckout = await mockGcash.findPendingForAccount(actor.accountId, data.kind, data.targetId)
        response.set('Cache-Control', 'private, no-store').json({
          success: true,
          data: {
            ...data,
            checkoutMode,
            mockAutoVerify,
            mockAcceptAnyCredentials,
            mockDemoAccounts: mockGcash.getDemoAccountsForClient(mockAcceptAnyCredentials),
            pendingMockCheckout,
          },
        })
      })
      .catch(next)
  })
  user.post('/mock-gcash/pay', mockGcashWrites, (request, response, next) => {
    void mockGcash.borrowerMockPay(actorOf(response), (request.body ?? {}) as Record<string, unknown>)
      .then(data => response.status(201).set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  user.post('/mock-gcash/:checkoutId/send-to-admin', mockGcashWrites, (request, response, next) => {
    void mockGcash.borrowerSendReceiptToAdmin(actorOf(response), request.params.checkoutId)
      .then(data => response.status(201).set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  user.get('/mock-gcash/:checkoutId/receipt-image', (request, response, next) => {
    const safeId = String(request.params.checkoutId ?? '').replace(/[^A-Za-z0-9_-]/g, '')
    const filename = request.query.download === '1' ? `mock-gcash-receipt-${safeId.slice(0, 12)}.png` : undefined
    void mockGcash.readReceiptImage(actorOf(response), request.params.checkoutId, 'borrower')
      .then(image => sendPrivateImage(response, image, filename))
      .catch(next)
  })
  user.get('/gcash-qr', (_request, response, next) => {
    void gcashConfig.readQr().then(image => sendPrivateImage(response, image)).catch(next)
  })
  user.post('/gcash-reference-check', writes, (request, response, next) => {
    void gcashRecords.checkReference(request.body?.gcashReference ?? request.body?.gcash_reference)
      .then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  user.post('/gcash-submissions', writes, receiptUpload, (request, response, next) => {
    void gcashRecords.submit(actorOf(response), (request.body ?? {}) as Record<string, unknown>, request.file)
      .then(data => response.status(201).set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  user.get('/gcash-submissions/:id/receipt-image', (request, response, next) => {
    void gcashRecords.readReceiptImage(actorOf(response), request.params.id, 'borrower')
      .then(image => sendPrivateImage(response, image))
      .catch(next)
  })
  user.get('/gcash-submissions/:id', (request, response, next) => {
    void gcashRecords.readSubmission(actorOf(response), request.params.id)
      .then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  user.post('/gcash-submissions/:id/cancel', writes, (request, response, next) => {
    void gcashRecords.cancelSubmission(actorOf(response), request.params.id)
      .then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  user.post('/sync', writes, controller.sync)
  user.post('/quote', writes, controller.quote)
  user.post('/checkout', writes, controller.prepare)
  user.post('/demo-checkout', writes, controller.demoCheckout)
  user.get('/:id/refund-options', controller.ownerRefundOptions)
  user.post('/:id/refund-requests', writes, controller.requestRefund)
  user.post('/refund-requests/:id/withdraw', writes, controller.withdrawRefundRequest)
  user.post('/:id/check', writes, controller.check)
  user.post('/:id/resume', writes, controller.resume)
  user.post('/:id/cancel', writes, controller.cancel)
  user.get('/receipt-deliveries', (_request, response, next) => {
    void receiptDelivery.listForBorrower(actorOf(response))
      .then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  user.get('/receipt-deliveries/:deliveryId/proof-image', (request, response, next) => {
    void receiptDelivery.readProofImage(actorOf(response), request.params.deliveryId, 'borrower')
      .then(image => sendPrivateImage(response, image))
      .catch(next)
  })
  user.get('/:id', controller.read)

  admin.use(requireCsrfForStateChanges)
  admin.get('/configuration/gcash', requireLibraryPermission('library.manage'), (_request, response, next) => {
    void gcashConfig.get().then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data })).catch(next)
  })
  admin.post('/configuration/gcash', requireLibraryPermission('library.manage'), writes, (request, response, next) => {
    void gcashConfig.save(actorOf(response), request.body).then(data => response.json({ success: true, data })).catch(next)
  })
  admin.put('/configuration/gcash', requireLibraryPermission('library.manage'), writes, (request, response, next) => {
    void gcashConfig.updateConfig(actorOf(response), request.body).then(data => response.json({ success: true, data })).catch(next)
  })
  admin.post('/configuration/gcash/qr', requireLibraryPermission('library.manage'), writes, qrUpload, (request, response, next) => {
    void gcashConfig.uploadQr(actorOf(response), request.file).then(data => response.json({ success: true, data })).catch(next)
  })
  admin.get('/gcash-submissions', requireLibraryPermission('desk.operate'), staffPrintingOnlyGuard, (request, response, next) => {
    void gcashRecords.listAdminQueue(actorOf(response), request.query as Record<string, unknown>)
      .then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.get('/gcash-submissions/:id/receipt-image', requireLibraryPermission('desk.operate'), (request, response, next) => {
    void gcashRecords.readReceiptImage(actorOf(response), request.params.id, 'staff')
      .then(image => sendPrivateImage(response, image))
      .catch(next)
  })
  admin.post('/gcash-reference-check', requireLibraryPermission('desk.operate'), writes, (request, response, next) => {
    void gcashRecords.checkReference(request.body?.gcashReference ?? request.body?.gcash_reference)
      .then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.get('/receipt-deliveries/capabilities', requireLibraryPermission('desk.operate'), (_request, response) => {
    response.set('Cache-Control', 'private, no-store').json({ success: true, data: receiptDelivery.capabilities() })
  })
  admin.post('/receipt-deliveries', requireLibraryPermission('desk.operate'), writes, proofUpload, (request, response, next) => {
    void receiptDelivery.send(actorOf(response), (request.body ?? {}) as Record<string, unknown>, request.file)
      .then(data => response.status(201).set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.get('/receipt-deliveries', requireLibraryPermission('desk.operate'), (request, response, next) => {
    void receiptDelivery.listForReceipt(actorOf(response), request.query as Record<string, unknown>)
      .then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.get('/receipt-deliveries/:deliveryId/proof-image', requireLibraryPermission('desk.operate'), (request, response, next) => {
    void receiptDelivery.readProofImage(actorOf(response), request.params.deliveryId, 'staff')
      .then(image => sendPrivateImage(response, image))
      .catch(next)
  })
  admin.get('/funds', requireLibraryPermission('library.manage'), controller.funds)
  admin.post('/funds/practice-transfers', requireLibraryPermission('library.manage'), writes, controller.draftPracticeTransfer)
  admin.post('/funds/practice-transfers/:id/confirm', requireLibraryPermission('library.manage'), writes, controller.confirmPracticeTransfer)
  admin.post('/funds/practice-transfers/:id/cancel', requireLibraryPermission('library.manage'), writes, controller.cancelPracticeTransfer)
  admin.post('/funds/transfer-fee', requireLibraryPermission('library.manage'), writes, controller.transferFee)
  admin.post('/funds/beneficiaries', requireLibraryPermission('library.manage'), writes, controller.beneficiary)
  admin.post('/funds/beneficiaries/:id', requireLibraryPermission('library.manage'), writes, controller.updateBank)
  admin.get('/refund-requests', requireLibraryPermission('library.manage'), controller.refundRequests)
  admin.get('/refund-requests-summary', requireLibraryPermission('library.manage'), controller.refundRequestSummary)
  admin.get('/refund-requests/:id', requireLibraryPermission('library.manage'), controller.refundRequestDetails)
  admin.post('/refund-requests/:id/reject', requireLibraryPermission('library.manage'), writes, controller.rejectRefundRequest)
  admin.post('/:id/refund-requests', requireLibraryPermission('library.manage'), writes, controller.requestRefund)
  admin.get('/:id/refund-options', requireLibraryPermission('library.manage'), controller.ownerRefundOptions)
  admin.post('/funds/sample-bank', requireLibraryPermission('library.manage'), writes, controller.sampleBank)
  admin.post('/funds/withdrawals', requireLibraryPermission('library.manage'), writes, controller.draftWithdrawal)
  admin.post('/funds/recover', requireLibraryPermission('library.manage'), writes, controller.recoverMoneyOut)
  admin.post('/funds/void', requireLibraryPermission('library.manage'), writes, controller.voidFine)
  admin.post('/funds/:id/confirm', requireLibraryPermission('library.manage'), writes, controller.submitMoneyOut)
  admin.post('/funds/:id/cancel', requireLibraryPermission('library.manage'), writes, controller.cancelMoneyOut)
  admin.post('/funds/:id/check', requireLibraryPermission('library.manage'), writes, controller.checkMoneyOut)
  admin.get('/:id/refunds', requireLibraryPermission('library.manage'), controller.refundOptions)
  admin.post('/:id/refunds', requireLibraryPermission('library.manage'), writes, controller.draftRefund)
  admin.get('/operations', requireLibraryPermission('library.manage'), controller.operations)
  admin.post('/recover', requireLibraryPermission('library.manage'), writes, controller.recover)
  admin.post('/:id/settlement', requireLibraryPermission('library.manage'), writes, controller.settlement)
  admin.get('/:id/settlement', requireLibraryPermission('library.manage'), controller.readSettlement)
  admin.get('/:id/receipt-image', requireLibraryPermission('desk.operate'), (request, response, next) => {
    void gcashRecords.readReceiptImage(actorOf(response), request.params.id, 'staff')
      .then(image => sendPrivateImage(response, image))
      .catch(next)
  })
  admin.post('/:id/verify', requireLibraryPermission('desk.operate'), writes, (request, response, next) => {
    void gcashRecords.verifySubmission(actorOf(response), request.params.id, (request.body ?? {}) as Record<string, unknown>)
      .then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.post('/:id/reject', requireLibraryPermission('desk.operate'), writes, (request, response, next) => {
    void gcashRecords.rejectSubmission(actorOf(response), request.params.id, (request.body ?? {}) as Record<string, unknown>)
      .then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.get('/', requireLibraryPermission('desk.operate'), staffPrintingOnlyGuard, (request, response, next) => {
    const q = request.query as Record<string, unknown>
    if (q.view === 'gcash' || q.status !== undefined || q.method !== undefined || q.search !== undefined) {
      void gcashRecords.listAdminQueue(actorOf(response), q)
        .then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
        .catch(next)
      return
    }
    controller.list(request, response, next)
  })
  admin.put('/fee-rules', requireLibraryPermission('library.manage'), writes, controller.setFee)
  admin.post('/:id/check', requireLibraryPermission('desk.operate'), writes, controller.adminCheck)
  admin.post('/:id/cancel', requireLibraryPermission('library.manage'), writes, controller.adminCancel)
  return { user, admin }
}

export const paymentRouters = createPaymentsRouters()

export function createPaymentWebhookRouter(gateway: ReturnType<typeof createPaymentGatewayService> = paymentGatewayService) {
  const router = Router()
  router.post('/', rateLimit({ windowMs: 60_000, limit: 150, standardHeaders: 'draft-7', legacyHeaders: false }),
    express.json({ limit: '32kb' }), (request, response, next) => {
      const received = localPaymentPreview && ['refund.succeeded', 'refund.failed'].includes(request.body?.event)
        ? localPaymentPreview.moneyOut.receiveRefund(request.get('x-callback-token'), request.body)
        : gateway.receive(request.get('x-callback-token'), request.body)
      void received
        .then(data => response.status(200).set('Cache-Control', 'no-store').json({ success: true, data })).catch(next)
    })
  return router
}
export const paymentWebhookRouter = createPaymentWebhookRouter()
