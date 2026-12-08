import { randomUUID } from 'node:crypto'
import rateLimit from 'express-rate-limit'
import {createDocumentRetention} from './document-retention.ts'
import { Router,type NextFunction,type Request,type Response } from 'express'
import multer from 'multer'
import { HttpError } from '../../core/http-error.ts'
import { requireCsrfForStateChanges } from '../auth/auth.middleware.js'
import { requireJwtRoles, requireLibraryPermission } from '../auth/jwt-auth.middleware.ts'
import { mockGcashService, type createMockGcashService } from '../payments/mock-gcash.service.ts'
import { receiptDeliveryService, type createReceiptDeliveryService } from '../payments/receipt-delivery.service.ts'
import { MAX_PAYMENT_PROOF_BYTES } from './payment-proof.storage.ts'
import { createPrintingRefundPdf } from './printing-refund.pdf.ts'
import { printingRefundsService, type createPrintingRefundsService } from './printing-refunds.service.ts'
import { printingController } from './printing.controller.ts'

const proofMulter = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PAYMENT_PROOF_BYTES, files: 1, fields: 12, fieldSize: 2048 },
  fileFilter: (_request, file, done) => {
    if (!['image/png', 'image/jpeg'].includes(file.mimetype)) {
      return done(new HttpError(422, 'PAYMENT_PROOF_INVALID', 'Choose a PNG or JPEG image.'))
    }
    done(null, true)
  },
})

function singleProofUpload(request: Request, response: Response, next: NextFunction) {
  proofMulter.single('proof')(request, response, (error) => {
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

function refundActor(response: Response) {
  const user = response.locals.authenticatedUser
  return { accountId: user?.accountId ?? user?.id, schoolId: user?.schoolId, role: user?.role }
}

function sendPrivatePng(response: Response, image: Buffer, downloadFilename?: string) {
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

function streamRefundPdf(response: Response, record: Awaited<ReturnType<ReturnType<typeof createPrintingRefundsService>['readRefundForPdf']>>, download: boolean) {
  const pdf = createPrintingRefundPdf(record)
  const safeName = record.refundNumber.replace(/[^A-Za-z0-9_-]/g, '-')
  response
    .status(200)
    .set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${safeName}.pdf"`,
      'Cache-Control': 'private, no-store',
    })
  pdf.on('error', (error) => response.destroy(error)).pipe(response)
}

export function createPrintingRefundRouters(
  refunds: ReturnType<typeof createPrintingRefundsService> = printingRefundsService,
  receiptDelivery: ReturnType<typeof createReceiptDeliveryService> = receiptDeliveryService,
  mockGcash: ReturnType<typeof createMockGcashService> = mockGcashService,
) {
  const refundWrites = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (_request, response) => String(response.locals.authenticatedUser?.accountId ?? response.locals.authenticatedUser?.id ?? 'unknown'),
    message: { success: false, code: 'PRINT_REFUND_RATE_LIMIT', message: 'Please wait a moment before sending another refund request.' },
  })
  const mockRefundWrites = rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (_request, response) => String(response.locals.authenticatedUser?.accountId ?? response.locals.authenticatedUser?.id ?? 'unknown'),
    message: { success: false, code: 'MOCK_GCASH_RATE_LIMIT', message: 'Please wait a moment before submitting another mock GCash refund.' },
  })

  const user = Router()
  user.post('/requests/:id/refund-request', requireJwtRoles('Student', 'Faculty'), requireCsrfForStateChanges, refundWrites, (request, response, next) => {
    void refunds
      .borrowerRequestRefund(refundActor(response), request.params.id, (request.body ?? {}) as Record<string, unknown>)
      .then((data) => response.status(201).set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  user.post('/refunds/:refundId/cancel', requireJwtRoles('Student', 'Faculty'), requireCsrfForStateChanges, refundWrites, (request, response, next) => {
    void refunds
      .borrowerCancelRefund(refundActor(response), request.params.refundId)
      .then((data) => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  user.get('/refunds/:refundId/pdf', requireJwtRoles('Student', 'Faculty'), (request, response, next) => {
    void refunds
      .readRefundForPdf(refundActor(response), request.params.refundId, 'borrower')
      .then((record) => streamRefundPdf(response, record, request.query.download === '1'))
      .catch(next)
  })
  user.get('/refunds/:refundId/proof-image', requireJwtRoles('Student', 'Faculty'), (request, response, next) => {
    const safeId = String(request.params.refundId ?? '').replace(/[^A-Za-z0-9_-]/g, '')
    const filename = request.query.download === '1' ? `gcash-refund-proof-${safeId.slice(0, 12)}.png` : undefined
    void refunds
      .readRefundProofImage(refundActor(response), request.params.refundId, 'borrower')
      .then((image) => sendPrivatePng(response, image, filename))
      .catch(next)
  })

  const admin = Router()
  admin.get('/refunds', requireLibraryPermission('library.manage'), (request, response, next) => {
    void refunds
      .librarianListRefunds(refundActor(response), request.query as Record<string, unknown>)
      .then((data) => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.get('/refunds/:refundId', requireLibraryPermission('library.manage'), (request, response, next) => {
    void refunds
      .librarianGetRefund(refundActor(response), request.params.refundId)
      .then((data) => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.post('/requests/:id/refunds', requireLibraryPermission('library.manage'), requireCsrfForStateChanges, refundWrites, singleProofUpload, (request, response, next) => {
    void refunds
      .librarianInitiateRefund(refundActor(response), request.params.id, (request.body ?? {}) as Record<string, unknown>, request.file)
      .then((data) => response.status(201).set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.post('/refunds/:refundId/approve', requireLibraryPermission('library.manage'), requireCsrfForStateChanges, refundWrites, (request, response, next) => {
    void refunds
      .librarianApproveRefund(refundActor(response), request.params.refundId, (request.body ?? {}) as Record<string, unknown>)
      .then((data) => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.post('/refunds/:refundId/reject', requireLibraryPermission('library.manage'), requireCsrfForStateChanges, refundWrites, (request, response, next) => {
    void refunds
      .librarianRejectRefund(refundActor(response), request.params.refundId, (request.body ?? {}) as Record<string, unknown>)
      .then((data) => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.post('/refunds/:refundId/complete', requireLibraryPermission('library.manage'), requireCsrfForStateChanges, refundWrites, singleProofUpload, (request, response, next) => {
    const body = (request.body ?? {}) as Record<string, unknown>
    const actor = refundActor(response)
    void refunds
      .librarianCompleteRefund(actor, request.params.refundId, body, request.file)
      .then(async (data) => {
        const shouldSend = body.sendReceipt === true || body.sendReceipt === 'true' || body.send_receipt === true || body.send_receipt === 'true'
        let delivery: unknown = null
        if (shouldSend) {
          const channel = body.deliveryChannel ?? body.delivery_channel ?? 'InApp'
          delivery = await receiptDelivery
            .send(actor, {
              receiptKind: 'PrintingRefund',
              receiptId: data.refundId,
              deliveryChannel: channel,
              note: body.receiptNote ?? body.receipt_note ?? body.note,
              requestKey: randomUUID(),
            })
            .catch(() => null)
        }
        response.set('Cache-Control', 'private, no-store').json({ success: true, data: delivery ? { ...data, receiptDelivery: delivery } : data })
      })
      .catch(next)
  })
  admin.post('/refunds/:refundId/mock-gcash-complete', requireLibraryPermission('library.manage'), requireCsrfForStateChanges, mockRefundWrites, (request, response, next) => {
    void mockGcash
      .librarianMockPayRefund(refundActor(response), request.params.refundId, (request.body ?? {}) as Record<string, unknown>)
      .then((data) => response.set('Cache-Control', 'private, no-store').json({ success: true, data }))
      .catch(next)
  })
  admin.get('/refunds/:refundId/pdf', requireLibraryPermission('library.manage'), (request, response, next) => {
    void refunds
      .readRefundForPdf(refundActor(response), request.params.refundId, 'admin')
      .then((record) => streamRefundPdf(response, record, request.query.download === '1'))
      .catch(next)
  })
  admin.get('/refunds/:refundId/proof-image', requireLibraryPermission('library.manage'), (request, response, next) => {
    const safeId = String(request.params.refundId ?? '').replace(/[^A-Za-z0-9_-]/g, '')
    const filename = request.query.download === '1' ? `gcash-refund-proof-${safeId.slice(0, 12)}.png` : undefined
    void refunds
      .readRefundProofImage(refundActor(response), request.params.refundId, 'admin')
      .then((image) => sendPrivatePng(response, image, filename))
      .catch(next)
  })

  return { user, admin }
}

const printingRefundRouters = createPrintingRefundRouters()

const maxDocumentMb=process.env.VERCEL?4:10
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:maxDocumentMb*1024*1024,files:1},fileFilter:(_request,file,done)=>{const allowed=['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document'];if(!allowed.includes(file.mimetype)){done(new HttpError(422,'PRINT_FILE_INVALID','Only PDF and DOCX documents are allowed.'));return}done(null,true)}})
const documentUpload=(request:Request,response:Response,next:NextFunction)=>upload.single('document')(request,response,(error)=>{if((error as {code?:string}|undefined)?.code==='LIMIT_FILE_SIZE')return next(new HttpError(422,'PRINT_FILE_TOO_LARGE',`The document must not exceed ${maxDocumentMb} MB.`));return error?next(error):next()})

const quoteLimit=rateLimit({windowMs:60_000,limit:8,standardHeaders:'draft-7',legacyHeaders:false,keyGenerator:(_request,response)=>String(response.locals.authenticatedUser?.accountId??response.locals.authenticatedUser?.id??'unidentified'),message:{success:false,message:'Please wait a minute before analyzing another document.'}})
export const userPrintingV1Router=Router()
userPrintingV1Router.get('/analyses/:id/preview',printingController.analysisPreview)
userPrintingV1Router.get('/requests/:id/preview',printingController.requestPreview)
userPrintingV1Router.post('/requests/:id/accept-price',printingController.acceptPrice)
userPrintingV1Router.get('/service-status',printingController.serviceStatus)
userPrintingV1Router.get('/printers/availability',printingController.availability)
userPrintingV1Router.get('/pricing',printingController.pricing)
userPrintingV1Router.get('/requests/:id/invoice',printingController.invoice)
userPrintingV1Router.get('/requests/:id/invoice/pdf',printingController.invoicePdf)
userPrintingV1Router.get('/requests',printingController.mine)
userPrintingV1Router.get('/receipts',printingController.myReceipts)
userPrintingV1Router.get('/receipts/:id',printingController.myReceipt)
userPrintingV1Router.get('/receipts/:id/pdf',printingController.myReceiptPdf)
userPrintingV1Router.post('/quote',quoteLimit,documentUpload,printingController.quote)
userPrintingV1Router.post('/requests',quoteLimit,documentUpload,printingController.submit)
userPrintingV1Router.put('/requests/:id/cancel',printingController.cancel)
userPrintingV1Router.use(printingRefundRouters.user)

export const adminPrintingV1Router=Router()
adminPrintingV1Router.use((request,response,next)=>{
  if(response.locals.authenticatedUser?.role!=='Staff')return next()
  const allowed=(request.method==='GET'&&(request.path==='/queue'||request.path==='/summary'||/^\/receipts\/\d+(?:\/pdf)?$/.test(request.path)||/^\/requests\/\d+\/invoice(?:\/pdf)?$/.test(request.path)||/^\/requests\/\d+\/(?:document|preview)$/.test(request.path)))
    ||(request.method==='POST'&&/^\/requests\/\d+\/(?:review-price|cash-payment)$/.test(request.path))
    ||(request.method==='PATCH'&&/^\/requests\/\d+\/status$/.test(request.path))
  return allowed?next():response.status(403).json({success:false,code:'STAFF_PRINTING_FORBIDDEN',message:'Staff may access only the printing queue and job actions.'})
})
adminPrintingV1Router.get('/document-retention',(request,response,next)=>{void createDocumentRetention().list(Number(response.locals.authenticatedUser.accountId)).then(data=>response.json({success:true,data})).catch(next)})
adminPrintingV1Router.patch('/requests/:id/document-hold',(request,response,next)=>{void createDocumentRetention().hold(Number(response.locals.authenticatedUser.accountId),request.params.id,request.body??{}).then(data=>response.json({success:true,data})).catch(next)})
adminPrintingV1Router.get('/setup',printingController.configuration)
adminPrintingV1Router.put('/setup',printingController.saveConfiguration)
adminPrintingV1Router.post('/requests/:id/review-price',printingController.reviewPrice)
adminPrintingV1Router.get('/requests/:id/preview',printingController.requestPreview)
adminPrintingV1Router.get('/summary',printingController.summary)
adminPrintingV1Router.get('/service-status',printingController.serviceStatus)
adminPrintingV1Router.patch('/service-status',printingController.setServiceStatus)
adminPrintingV1Router.get('/requests/:id/invoice',printingController.invoice)
adminPrintingV1Router.get('/requests/:id/invoice/pdf',printingController.invoicePdf)
adminPrintingV1Router.get('/queue',printingController.queue)
adminPrintingV1Router.post('/requests/:id/cash-payment',printingController.cash)
adminPrintingV1Router.get('/receipts/:id',printingController.adminReceipt)
adminPrintingV1Router.get('/receipts/:id/pdf',printingController.adminReceiptPdf)
adminPrintingV1Router.post('/receipts/:id/reverse',printingController.reverseReceipt)
adminPrintingV1Router.patch('/requests/:id/status',printingController.status)
adminPrintingV1Router.get('/requests/:id/document',printingController.downloadDocument)
adminPrintingV1Router.get('/report.pdf',printingController.printReport)
adminPrintingV1Router.get('/supplies',printingController.supplies)
adminPrintingV1Router.get('/supplies/ink/color-types',printingController.inkColorTypes)
adminPrintingV1Router.post('/supplies/ink/color-types',printingController.saveInkColorType)
adminPrintingV1Router.patch('/supplies/ink/color-types/:id',printingController.updateInkColorType)
adminPrintingV1Router.get('/supplies/paper/sizes',printingController.paperSizes)
adminPrintingV1Router.post('/supplies/paper/sizes',printingController.createPaperSize)
adminPrintingV1Router.patch('/supplies/paper/sizes/:id',printingController.updatePaperSize)
adminPrintingV1Router.delete('/supplies/paper/sizes/:id',printingController.deletePaperSize)
adminPrintingV1Router.patch('/supplies/ink/:id',printingController.updateInk)
adminPrintingV1Router.delete('/supplies/ink/:id',printingController.deleteInk)
adminPrintingV1Router.get('/supplies/movements',printingController.movements)
adminPrintingV1Router.get('/finance/summary',printingController.financeSummary)
adminPrintingV1Router.get('/finance/entries',printingController.financeEntries)
adminPrintingV1Router.get('/finance/report.pdf',printingController.financeReport)
adminPrintingV1Router.get('/revenue/summary',printingController.revenueSummary)
adminPrintingV1Router.get('/revenue/entries',printingController.revenueEntries)
adminPrintingV1Router.get('/expenses/summary',printingController.expenseSummary)
adminPrintingV1Router.get('/restocks',printingController.restockHistory)
adminPrintingV1Router.get('/stock-usage',printingController.stockUsageHistory)
adminPrintingV1Router.get('/reports/revenue.pdf',printingController.revenueReport)
adminPrintingV1Router.get('/reports/stock-expenses.pdf',printingController.stockExpenseReport)
adminPrintingV1Router.post('/supplies/ink/:id/movements',printingController.inkMovement)
adminPrintingV1Router.post('/supplies/ink/:id/restock',printingController.restockInk)
adminPrintingV1Router.post('/supplies/ink/:id/use-bottle',printingController.useInkBottle)
adminPrintingV1Router.post('/supplies/ink',printingController.createInk)
adminPrintingV1Router.post('/supplies/paper/:id/movements',printingController.paperMovement)
adminPrintingV1Router.post('/supplies/paper/:id/restock',printingController.addPaperStock)
adminPrintingV1Router.post('/supplies/paper/:id/open-ream',printingController.openPaperReam)
adminPrintingV1Router.get('/supplies/report.pdf',printingController.supplyReport)
adminPrintingV1Router.use(printingRefundRouters.admin)

export const printingRouter=Router()
printingRouter.get('/availability',printingController.availability)
printingRouter.get('/pricing',printingController.pricing)
printingRouter.get('/requests',printingController.mine)
printingRouter.post('/quote',quoteLimit,documentUpload,printingController.quote)
printingRouter.post('/requests',documentUpload,printingController.submit)
