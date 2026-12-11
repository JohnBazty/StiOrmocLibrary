import {ownershipRouter} from './ownership-transfer.routes.ts'
import {facultyDepartmentsService} from './faculty-departments.ts'
import { Router, type NextFunction, type Request, type Response } from 'express'
import { requireLibraryPermission } from '../auth/jwt-auth.middleware.ts'
import { parseActiveUserFilters, parseUserFilters, usersRepository } from './users.repository.ts'
import { createStaffAccount } from '../auth/registration.service.ts'

const handle = (fn: (request: Request, response: Response) => Promise<void>) =>
  (request: Request, response: Response, next: NextFunction) => { void fn(request, response).catch(next) }
const actor = (response: Response) => response.locals.authenticatedUser?.accountId

export const usersRouter = Router()
usersRouter.use('/ownership',ownershipRouter)
usersRouter.get('/summary', requireLibraryPermission('accounts.manage'), handle(async (_request, response) => { response.set('Cache-Control','private, no-store').json({ success: true, data: await usersRepository.summary() }) }))
usersRouter.get('/programs', handle(async (request, response) => {
  const { status } = parseUserFilters(request.query)
  response.set('Cache-Control', 'private, no-store').json({ success: true, data: await usersRepository.programs(status) })
}))
usersRouter.get('/directory', requireLibraryPermission('accounts.manage'), handle(async (request, response) => {
  const result = await usersRepository.directory(parseUserFilters(request.query))
  response.set('Cache-Control', 'private, no-store').json({ success: true, data: result.rows, meta: { pagination: result.pagination } })
}))
usersRouter.get('/active', handle(async (request, response) => {
  const result = await usersRepository.active(parseActiveUserFilters(request.query))
  response.json({ success: true, data: result.rows, meta: { pagination: result.pagination } })
}))
usersRouter.post('/staff', requireLibraryPermission('accounts.manage'), handle(async (request, response) => {
  const data = await createStaffAccount(actor(response), request.body)
  response.set('Cache-Control', 'private, no-store').status(201).json({ success: true, data })
}))
usersRouter.get('/:accountId/department', requireLibraryPermission('library.manage'), handle(async(request,response)=>{response.set('Cache-Control','private, no-store').json({success:true,data:await facultyDepartmentsService.read(actor(response),request.params.accountId)})}))
usersRouter.post('/:accountId/department', requireLibraryPermission('library.manage'), handle(async(request,response)=>{response.set('Cache-Control','private, no-store').json({success:true,data:await facultyDepartmentsService.save(actor(response),request.params.accountId,request.body??{})})}))
usersRouter.get('/:accountId', handle(async (request, response) => {
  response.json({ success: true, data: await usersRepository.detail(request.params.accountId) })
}))
usersRouter.post('/:accountId/status', requireLibraryPermission('accounts.manage'), handle(async (request, response) => {
  response.json({ success: true, data: await usersRepository.changeStatus(request.params.accountId, actor(response), request.body ?? {}) })
}))
usersRouter.post('/:accountId/unlock', requireLibraryPermission('accounts.manage'), handle(async (request, response) => {
  response.json({ success: true, data: await usersRepository.unlockSignIn(request.params.accountId, actor(response), request.body ?? {}) })
}))
usersRouter.post('/:accountId/temporary-password', requireLibraryPermission('accounts.manage'), handle(async (request, response) => {
  // Shown once: never cached.
  response.set('Cache-Control', 'no-store').json({ success: true, data: await usersRepository.setTemporaryPassword(request.params.accountId, actor(response), request.body ?? {}) })
}))
export const adminUsersV1Router = usersRouter

export const selfProfileRouter = Router()
selfProfileRouter.get('/me', handle(async (_request, response) => {
  response.set('Cache-Control', 'private, no-store').json({ success: true, data: await usersRepository.ownProfile(actor(response)) })
}))
selfProfileRouter.patch('/me', handle(async (request, response) => {
  const accountId = actor(response)
  response.set('Cache-Control', 'private, no-store').json({ success: true, data: await usersRepository.editProfile(accountId, accountId, request.body ?? {}) })
}))
