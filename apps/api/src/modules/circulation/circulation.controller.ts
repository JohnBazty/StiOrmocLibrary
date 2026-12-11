import type { NextFunction, Request, Response } from 'express'
import { HttpError } from '../../core/http-error.ts'
import { circulationService, createCirculationService } from './circulation.service.ts'
import { circulationCaseService, createCirculationCaseService } from './circulation-case.service.ts'

type Service = ReturnType<typeof createCirculationService>
type CaseService = ReturnType<typeof createCirculationCaseService>
function normalizeActorRole(role?: string) {
  if (role === 'Library Staff') return 'Staff'
  if (role === 'System Administrator') return 'Admin'
  return role
}
function authenticatedAccount(response: Response) {
  const user = response.locals.authenticatedUser as { accountId?: number; id?: number } | undefined
  if (response.locals.authenticationType === 'session') {
    if (!Number.isSafeInteger(user?.accountId) || Number(user?.accountId) < 1) {
      throw new HttpError(401, 'SESSION_UPGRADE_REQUIRED', 'Please sign in again using the updated login.')
    }
    return Number(user!.accountId)
  }
  return user?.accountId ?? user?.id
}
function authenticatedActor(response: Response) {
  const user = response.locals.authenticatedUser as { accountId?: number; id?: number; role?: string } | undefined
  return { accountId: authenticatedAccount(response), role: normalizeActorRole(user?.role) }
}
function asyncController(handler: (request: Request, response: Response) => Promise<void>) {
  return async (request: Request, response: Response, next: NextFunction) => { try { await handler(request, response) } catch (error) { next(error) } }
}
export function createCirculationController(service: Service = circulationService, caseService: CaseService = circulationCaseService) {
  return {
    listCases: asyncController(async (request, response) => { response.json({ success: true, data: await caseService.listCases(request.query as Record<string, unknown>) }) }),
    getCase: asyncController(async (request, response) => { response.json({ success: true, data: await caseService.getCaseDetail(request.params.caseId) }) }),
    addCaseNote: asyncController(async (request, response) => { response.json({ success: true, data: await caseService.addNote(authenticatedAccount(response), request.params.caseId, request.body) }) }),
    recordCaseDisposition: asyncController(async (request, response) => { response.json({ success: true, data: await caseService.recordDisposition(authenticatedAccount(response), request.params.caseId, request.body) }) }),
    resolveCase: asyncController(async (request, response) => { response.json({ success: true, data: await caseService.closeCase(authenticatedAccount(response), request.params.caseId, request.body, 'Resolved') }) }),
    dismissCase: asyncController(async (request, response) => { response.json({ success: true, data: await caseService.closeCase(authenticatedAccount(response), request.params.caseId, request.body, 'Dismissed') }) }),
    reopenCase: asyncController(async (request, response) => { response.json({ success: true, data: await caseService.reopenCase(authenticatedAccount(response), request.params.caseId, request.body) }) }),
    myBooks: asyncController(async (_request, response) => { response.set('Cache-Control', 'private, no-store').json({ success: true, data: await service.myBooks(authenticatedAccount(response)) }) }),
    cartState: asyncController(async (_request,response) => { response.set('Cache-Control','private, no-store').json({success:true,data:await service.cartState(authenticatedAccount(response))}) }),
    history: asyncController(async (request, response) => { response.json({ success: true, data: await service.history(authenticatedAccount(response), request.query as Record<string, unknown>) }) }),
    preflightRenewal: asyncController(async (request, response) => {
      response.json({
        success: true,
        data: await service.preflightRenewal(authenticatedActor(response), request.params.transactionId),
      })
    }),
    submitRenewal: asyncController(async (request, response) => {
      const data = await service.submitRenewal(authenticatedActor(response), request.params.transactionId, request.body)
      response.json({ success: true, message: data.decisionSummary, data })
    }),
    staffRenewal: asyncController(async (request, response) => {
      const data = await service.staffRenewal(authenticatedActor(response), request.params.transactionId, request.body)
      response.json({ success: true, message: data.decisionSummary, data })
    }),
    submitBorrowRequest: asyncController(async (_request, response) => {
      const data = await service.submitBorrowRequest(authenticatedAccount(response), response.locals.borrowCart)
      response.status(201).json({ success: true, message: 'Borrow request submitted successfully.', data })
    }),
    cancelRequest: asyncController(async (request, response) => {
      response.json({
        success: true,
        message: 'Pending borrow request cancelled and the physical copy was released.',
        data: await service.cancelRequest(authenticatedActor(response), request.params.id, request.body),
      })
    }),
    monitor: asyncController(async (request, response) => { response.json({ success: true, data: await service.monitor(request.query as Record<string, unknown>) }) }),
    preflightCheckout: asyncController(async (request, response) => {
      response.json({
        success: true,
        data: await service.preflightCheckout(authenticatedAccount(response), request.body),
      })
    }),
    confirmCheckout: asyncController(async (request, response) => { response.status(201).json({ success: true, message: 'Checkout confirmed successfully.', data: await service.confirmCheckout(authenticatedAccount(response), request.body) }) }),
    fulfillClaim: asyncController(async (request, response) => {
      response.status(201).json({
        success: true,
        message: 'Identity and barcode verified. The counter claim is now an active loan.',
        data: await service.fulfillClaim(authenticatedActor(response), request.body),
      })
    }),
    returnBook: asyncController(async (request, response) => {
      const token = request.body?.fineReviewToken
      const data = await service.returnBook(authenticatedAccount(response), request.params.transactionId, { reviewedFineToken: typeof token === 'string' ? token : null })
      response.json({ success: true, message: 'Return completed successfully.', data })
    }),
    calculatePenalty: asyncController(async (request, response) => { response.json({ success: true, data: await service.calculatePenalty(request.params.transactionId) }) }),
    notifications: asyncController(async (request, response) => { response.json({ success: true, data: await service.adminNotifications(request.query.limit) }) }),
  }
}
export const circulationController = createCirculationController()
