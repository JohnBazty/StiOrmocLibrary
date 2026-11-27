import { type NextFunction, type Request, type Response, Router } from 'express'
import { ok } from '../../core/http.ts'
import {
  commitPhysicalCopyMutation,
  getPhysicalCopyMutationTransaction,
  physicalCopyMutationGuard,
  rollbackPhysicalCopyMutation,
} from './physical-copy-mutation.middleware.ts'
import {
  addCopiesToTitle,
  archivePhysicalCopy,
  bulkRemovePhysicalCopies,
  bulkUpdatePhysicalCopies,
  deletePhysicalCopy,
  updatePhysicalCopy,
  updateTitleBorrowLimit,
} from './physical-copy.service.ts'
import { requireCatalogManager } from '../catalog/catalog.rbac.ts'
import { changeAvailability, changeCondition, exportCsv, exportPdf, getCopies, getSummary, scanBarcode } from './inventory.controller.ts'
import { validateAvailabilityMutation, validateConditionMutation } from './inventory.validation.ts'
import { thesisInventoryRouter } from './thesis-inventory.routes.ts'
import { inventoryActor } from './inventory-actor.ts'

export const inventoryRouter = Router()
inventoryRouter.get('/', requireCatalogManager, getCopies)
inventoryRouter.get('/summary', requireCatalogManager, getSummary)
inventoryRouter.get('/copies', requireCatalogManager, getCopies)
inventoryRouter.post('/scans', requireCatalogManager, scanBarcode)
inventoryRouter.patch('/copies/condition', requireCatalogManager, validateConditionMutation, changeCondition)
inventoryRouter.patch('/copies/availability', requireCatalogManager, validateAvailabilityMutation, changeAvailability)
inventoryRouter.get('/export.csv', requireCatalogManager, exportCsv)
inventoryRouter.get('/export.pdf', requireCatalogManager, exportPdf)
inventoryRouter.use('/thesis', thesisInventoryRouter)

inventoryRouter.patch('/titles/:titleId/borrow-limit', requireCatalogManager, async (request, response, next) => {
  try {
    const result = await updateTitleBorrowLimit(undefined, request.params.titleId, request.body)
    return response.json({
      success: true,
      message: result.maxBorrowableCopies === null
        ? 'Per-book borrowable copy limit cleared (all available copies borrowable).'
        : `Per-book borrowable copy limit set to ${result.maxBorrowableCopies}.`,
      data: result,
    })
  } catch (error) { return next(error) }
})

inventoryRouter.post('/titles/:titleId/copies', requireCatalogManager, async (request, response, next) => {
  try {
    const result = await addCopiesToTitle(undefined, request.params.titleId, request.body)
    return response.status(201).json({
      success: true,
      message: `${result.addedCount} physical ${result.addedCount === 1 ? 'copy' : 'copies'} added.`,
      data: result,
    })
  } catch (error) { return next(error) }
})

inventoryRouter.patch('/copies/bulk', requireCatalogManager, async (request, response, next) => {
  try {
    const result = await bulkUpdatePhysicalCopies(undefined, request.body)
    return response.json({
      success: true,
      message: `${result.updatedCount} physical ${result.updatedCount === 1 ? 'copy' : 'copies'} updated.`,
      data: result,
    })
  } catch (error) { return next(error) }
})

const handleBulkRemove = async (request: Request, response: Response, next: NextFunction) => {
  try {
    const result = await bulkRemovePhysicalCopies(undefined, request.body, inventoryActor(request, response))
    return response.json({
      success: true,
      message: `Removed ${result.deletedCount + result.archivedCount} physical ${result.deletedCount + result.archivedCount === 1 ? 'copy' : 'copies'} (${result.deletedCount} deleted, ${result.archivedCount} archived).`,
      data: result,
    })
  } catch (error) { return next(error) }
}

inventoryRouter.delete('/copies/bulk', requireCatalogManager, handleBulkRemove)
inventoryRouter.post('/copies/bulk-remove', requireCatalogManager, handleBulkRemove)

inventoryRouter.patch('/copies/:copyId', requireCatalogManager, async (request, response, next) => {
  try {
    const result = await updatePhysicalCopy(undefined, request.params.copyId, request.body)
    return response.json({ success: true, message: 'Physical copy details updated successfully.', data: result })
  } catch (error) { return next(error) }
})

inventoryRouter.post(
  '/copies/:copyId/archive',
  requireCatalogManager,
  physicalCopyMutationGuard('archive'),
  async (request: Request, response: Response, next: NextFunction) => {
    const transaction = getPhysicalCopyMutationTransaction(response)
    try {
      const result = await archivePhysicalCopy(transaction, request.body?.reason, inventoryActor(request, response))
      await commitPhysicalCopyMutation(transaction)
      return response.json({ success: true, message: 'Physical copy archived successfully.', data: result })
    } catch (error) {
      await rollbackPhysicalCopyMutation(transaction)
      return next(error)
    }
  },
)

inventoryRouter.delete(
  '/copies/:copyId',
  requireCatalogManager,
  physicalCopyMutationGuard('delete'),
  async (_request: Request, response: Response, next: NextFunction) => {
    const transaction = getPhysicalCopyMutationTransaction(response)
    try {
      const result = await deletePhysicalCopy(transaction, inventoryActor(_request, response))
      await commitPhysicalCopyMutation(transaction)
      return response.json({ success: true, message: 'Physical copy deleted successfully.', data: result })
    } catch (error) {
      await rollbackPhysicalCopyMutation(transaction)
      return next(error)
    }
  },
)
