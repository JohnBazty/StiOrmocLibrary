import { lockShelfCapacity } from '../shelf-capacity.service.ts'
import type { Pool } from '../../../config/db.js'
import { db } from '../../../config/db.js'
import { HttpError } from '../../../core/http-error.ts'
import {
  findCategoryByName, insertCategory, listCategoriesWithCounts, lockActiveCategoryAssets,
  lockCategory, lockManagedShelfByLabel, lockReassignmentCategories, reassignCategoryMaterials,
  recordCategoryShelfEvent, updateCategoryRow,
} from './category.repository.ts'
import { parseCategoryId, validateCategoryPayload, type CategoryCompartment } from './category.validation.ts'

function validationError(errors: Record<string, string>) {
  return new HttpError(422, 'CATEGORY_VALIDATION_FAILED', 'The category contains invalid fields.', { errors })
}

function duplicateError(categoryName: string) {
  return new HttpError(422, 'CATEGORY_NAME_ALREADY_EXISTS', 'A category with this name already exists.', {
    errors: { categoryName: `"${categoryName}" is already registered.` },
  })
}

function shelfError() {
  return new HttpError(422, 'CATEGORY_SHELF_NOT_MANAGED', 'Select a shelf from Category Management.', {
    errors: { shelfLocation: 'Select one of the managed shelves in Category Management.' },
  })
}

function validateShelfPosition(shelf: Record<string, unknown>, column: number, row: number, compartments?: CategoryCompartment[]) {
  const list = compartments?.length ? compartments : [{ column, row }]
  for (const item of list) {
    if (item.column > Number(shelf.column_count) || item.row > Number(shelf.row_count)) {
      throw new HttpError(422, 'CATEGORY_SHELF_POSITION_INVALID', 'Choose a column and row that exist on the selected shelf.', {
        errors: {
          shelfColumn: `Choose Column 1–${shelf.column_count}.`,
          shelfRow: `Choose Row 1–${shelf.row_count}.`,
          shelfCompartments: `Choose compartments within Column 1–${shelf.column_count}, Row 1–${shelf.row_count}.`,
        },
      })
    }
  }
}

function isDuplicateKey(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error &&
    (error.code === 'ER_DUP_ENTRY' || error.code === '23505')
}

export function createCategoryService(database: Pool = db) {
  return {
    list: () => listCategoriesWithCounts(database),

    async create(body: unknown) {
      const validation = validateCategoryPayload(body)
      if (!validation.isValid) throw validationError(validation.errors)
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        await lockShelfCapacity(connection)
        if (await findCategoryByName(connection, validation.data.categoryName)) throw duplicateError(validation.data.categoryName)
        const shelf = await lockManagedShelfByLabel(connection, validation.data.shelfLocation)
        if (!shelf) throw shelfError()
        validateShelfPosition(shelf, validation.data.shelfColumn, validation.data.shelfRow, validation.data.shelfCompartments)
        const categoryId = await insertCategory(connection, validation.data)
        await connection.commit()
        return { categoryId, ...validation.data }
      } catch (error) {
        await connection.rollback()
        if (isDuplicateKey(error)) throw duplicateError(validation.data.categoryName)
        throw error
      } finally { connection.release() }
    },

    async update(categoryIdValue: unknown, body: unknown, actorAccountId: number | null = null) {
      const parsed = parseCategoryId(categoryIdValue)
      if (parsed.value === null) throw new HttpError(422, 'INVALID_CATEGORY_ID', parsed.error as string)
      const categoryId = parsed.value
      const validation = validateCategoryPayload(body)
      if (!validation.isValid) throw validationError(validation.errors)
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        await lockShelfCapacity(connection)
        const previous = await lockCategory(connection, categoryId)
        if (!previous) throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'The requested category does not exist.')
        if (await findCategoryByName(connection, validation.data.categoryName, categoryId)) throw duplicateError(validation.data.categoryName)
        const shelf = await lockManagedShelfByLabel(connection, validation.data.shelfLocation)
        if (!shelf) throw shelfError()
        validateShelfPosition(shelf, validation.data.shelfColumn, validation.data.shelfRow, validation.data.shelfCompartments)
        await updateCategoryRow(connection, categoryId, validation.data)
        await recordCategoryShelfEvent(connection, actorAccountId, 'Category default location changed', {
          categoryId, categoryName: validation.data.categoryName,
          previousCategoryShelf: previous.shelf_location,
          shelfLocation: validation.data.shelfLocation,
          shelfColumn: validation.data.shelfColumn,
          shelfRow: validation.data.shelfRow,
          shelfCompartments: validation.data.shelfCompartments,
        })
        await connection.commit()
        return { categoryId, ...validation.data }
      } catch (error) {
        await connection.rollback()
        if (isDuplicateKey(error)) throw duplicateError(validation.data.categoryName)
        throw error
      } finally { connection.release() }
    },

    async remove(categoryIdValue: unknown) {
      const parsed = parseCategoryId(categoryIdValue)
      if (parsed.value === null) throw new HttpError(422, 'INVALID_CATEGORY_ID', parsed.error as string)
      const categoryId = parsed.value
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        await lockShelfCapacity(connection)
        const category = await lockCategory(connection, categoryId)
        if (!category) throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'The requested category does not exist.')
        const counts = await lockActiveCategoryAssets(connection, categoryId)
        if (counts.books + counts.theses + counts.legacyAssets > 0) {
          throw new HttpError(422, 'CATEGORY_HAS_ASSIGNED_MATERIALS', 'Cannot delete category while materials are assigned to it.', {
            categoryId, categoryName: category.category_name,
            totalBooksCount: counts.books, totalThesisCount: counts.theses, legacyAssetsCount: counts.legacyAssets,
          })
        }
        await connection.execute('DELETE FROM categories WHERE category_id = ?', [categoryId])
        await connection.commit()
        return { categoryId, deleted: true }
      } catch (error) {
        await connection.rollback()
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23503') {
          throw new HttpError(422, 'CATEGORY_HAS_HISTORICAL_MATERIALS', 'This category is used by retained catalog records and cannot be deleted.')
        }
        throw error
      } finally { connection.release() }
    },

    async reassign(body: unknown, actorAccountId: number | null = null) {
      const input = body && typeof body === 'object' ? body as Record<string, unknown> : {}
      const oldId = parseCategoryId(input.oldCategoryId ?? input.old_category_id, 'oldCategoryId')
      const targetId = parseCategoryId(input.targetCategoryId ?? input.target_category_id, 'targetCategoryId')
      const errors: Record<string, string> = {}
      if (oldId.error) errors.oldCategoryId = oldId.error
      if (targetId.error) errors.targetCategoryId = targetId.error
      if (oldId.value !== null && oldId.value === targetId.value) errors.targetCategoryId = 'Target category must be different from the old category.'
      if (Object.keys(errors).length) throw validationError(errors)

      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        await lockShelfCapacity(connection)
        const categories = await lockReassignmentCategories(connection, oldId.value as number, targetId.value as number)
        if (!categories.some((category) => Number(category.category_id) === oldId.value)) throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'The old category does not exist.')
        const targetCategory = categories.find((category) => Number(category.category_id) === targetId.value)
        if (!targetCategory) throw new HttpError(404, 'TARGET_CATEGORY_NOT_FOUND', 'The target category does not exist.')
        const shelf = await lockManagedShelfByLabel(connection, String(targetCategory.shelf_location))
        if (!shelf) throw shelfError()
        validateShelfPosition(shelf, Number(targetCategory.shelf_column), Number(targetCategory.shelf_row))
        const result = await reassignCategoryMaterials(connection, oldId.value as number, targetId.value as number)
        await recordCategoryShelfEvent(connection, actorAccountId, 'Category reassigned', {
          oldCategoryId: oldId.value, targetCategoryId: targetId.value,
          shelfLocation: targetCategory.shelf_location, ...result,
        })
        await connection.commit()
        return { oldCategoryId: oldId.value, targetCategoryId: targetId.value, deletedOldCategory: false, ...result }
      } catch (error) {
        await connection.rollback()
        throw error
      } finally { connection.release() }
    },
  }
}

export const categoryService = createCategoryService()
