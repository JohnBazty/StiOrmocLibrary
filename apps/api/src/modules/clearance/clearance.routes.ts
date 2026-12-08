import { Router, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import { requireCsrfForStateChanges } from '../auth/auth.middleware.js'
import { requireJwtRoles, requireLibraryPermission } from '../auth/jwt-auth.middleware.ts'
import { clearanceController } from './clearance.controller.ts'
import { lostBookSettingsService, type createLostBookSettingsService } from './lost-book-settings.service.ts'

function settingsActor(response: Response) {
  const user = response.locals.authenticatedUser as { accountId?: number; id?: number; role?: string } | undefined
  return { accountId: user?.accountId ?? user?.id, role: user?.role }
}

function handleAsync(handler: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response, next: NextFunction) => { void handler(request, response).catch(next) }
}

export function createLostBookSettingsRouters(
  settings: ReturnType<typeof createLostBookSettingsService> = lostBookSettingsService,
) {
  const writeLimit = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (_request, response) => String(response.locals.authenticatedUser?.accountId ?? response.locals.authenticatedUser?.id ?? 'unknown'),
    message: { success: false, code: 'LOST_BOOK_SETTINGS_RATE_LIMIT', message: 'Please wait a moment before updating lost-book rules again.' },
  })

  const userLostBookPolicyRouter = Router()
  userLostBookPolicyRouter.get(
    '/lost-book-policy',
    requireJwtRoles('Student', 'Faculty'),
    handleAsync(async (_request, response) => {
      response.set('Cache-Control', 'private, no-store').json({
        success: true,
        data: await settings.getBorrowerPolicy(settingsActor(response)),
      })
    }),
  )

  const adminLostBookSettingsRouter = Router()
  adminLostBookSettingsRouter.get(
    '/lost-book-settings',
    requireLibraryPermission('library.manage'),
    handleAsync(async (_request, response) => {
      response.set('Cache-Control', 'private, no-store').json({
        success: true,
        data: await settings.getAdminSettings(settingsActor(response)),
      })
    }),
  )
  adminLostBookSettingsRouter.put(
    '/lost-book-settings',
    requireLibraryPermission('library.manage'),
    requireCsrfForStateChanges,
    writeLimit,
    handleAsync(async (request, response) => {
      response.set('Cache-Control', 'private, no-store').json({
        success: true,
        data: await settings.updateAdminSettings(settingsActor(response), request.body),
      })
    }),
  )

  return { userLostBookPolicyRouter, adminLostBookSettingsRouter }
}

const defaultLostBookSettingsRouters = createLostBookSettingsRouters()

export const userClearanceV1Router = Router()
userClearanceV1Router.get('/me', clearanceController.mine)
userClearanceV1Router.get('/schedule', clearanceController.schedule)
userClearanceV1Router.use(defaultLostBookSettingsRouters.userLostBookPolicyRouter)
userClearanceV1Router.post('/lost-books/:transactionId/report', clearanceController.reportLost)

export const adminClearanceV1Router = Router()
adminClearanceV1Router.get('/schedule', clearanceController.schedule)
adminClearanceV1Router.get('/schedule/terms', clearanceController.scheduleTerms)
adminClearanceV1Router.put('/schedule', requireJwtRoles('Librarian'), clearanceController.saveSchedule)
adminClearanceV1Router.post('/schedule/:scheduleId/cancel', requireJwtRoles('Librarian'), clearanceController.cancelSchedule)
adminClearanceV1Router.use(defaultLostBookSettingsRouters.adminLostBookSettingsRouter)
adminClearanceV1Router.get('/export.csv', clearanceController.exportCsv)
adminClearanceV1Router.get('/', clearanceController.list)
adminClearanceV1Router.get('/:userId', clearanceController.detail)
adminClearanceV1Router.post('/:userId/overrides', clearanceController.applyOverride)
adminClearanceV1Router.post('/:userId/overrides/:overrideId/revoke', clearanceController.revokeOverride)
adminClearanceV1Router.patch('/lost-books/:reportId', requireJwtRoles('Librarian'), clearanceController.decideLost)
adminClearanceV1Router.patch('/lost-books/:reportId/resolution', requireJwtRoles('Librarian'), clearanceController.resolveLost)
adminClearanceV1Router.post('/lost-books/loans/:transactionId/report', requireJwtRoles('Librarian'), clearanceController.reportLost)
adminClearanceV1Router.patch('/lost-books/:reportId/payment', requireJwtRoles('Librarian'), clearanceController.settleLost)
adminClearanceV1Router.patch('/lost-books/:reportId/replacement', requireJwtRoles('Librarian'), clearanceController.replaceLost)

export const clearanceRouter = Router()
