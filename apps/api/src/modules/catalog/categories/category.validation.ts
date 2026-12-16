export type CategoryCompartment = { column: number; row: number }
export type CategoryInput = {
  categoryName: string
  description: string
  shelfLocation: string
  shelfColumn: number
  shelfRow: number
  shelfCompartments: CategoryCompartment[]
}
export type CategoryValidationResult = { isValid: boolean; data: CategoryInput; errors: Record<string, string> }

const CATEGORY_NAME_MAX = 100
const DESCRIPTION_MAX = 255
const SHELF_LOCATION_MAX = 100

function normalizedString(value: unknown) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
}

export function parseStoredCompartments(raw: unknown, fallbackColumn = 1, fallbackRow = 1): CategoryCompartment[] {
  const list = typeof raw === 'string'
    ? (() => { try { return JSON.parse(raw) } catch { return [] } })()
    : raw
  const seen = new Set<string>()
  const parsed: CategoryCompartment[] = []
  if (Array.isArray(list)) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const entry = item as Record<string, unknown>
      const column = Number(entry.column ?? entry.shelfColumn ?? entry.shelf_column)
      const row = Number(entry.row ?? entry.shelfRow ?? entry.shelf_row)
      if (!Number.isSafeInteger(column) || column < 1 || column > 12) continue
      if (!Number.isSafeInteger(row) || row < 1 || row > 12) continue
      const key = `${column}:${row}`
      if (seen.has(key)) continue
      seen.add(key)
      parsed.push({ column, row })
    }
  }
  if (parsed.length) return parsed
  const safeCol = Number.isSafeInteger(fallbackColumn) && fallbackColumn >= 1 && fallbackColumn <= 12 ? fallbackColumn : 1
  const safeRow = Number.isSafeInteger(fallbackRow) && fallbackRow >= 1 && fallbackRow <= 12 ? fallbackRow : 1
  return [{ column: safeCol, row: safeRow }]
}

export function validateCategoryPayload(body: unknown): CategoryValidationResult {
  const input = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const errors: Record<string, string> = {}
  const categoryName = normalizedString(input.categoryName ?? input.category_name)
  const rawDescription = input.description ?? ''
  const description = normalizedString(rawDescription)
  const shelfLocation = normalizedString(input.shelfLocation ?? input.shelf_location)
  let shelfColumn = Number(input.shelfColumn ?? input.shelf_column ?? 1)
  let shelfRow = Number(input.shelfRow ?? input.shelf_row ?? 1)

  if (typeof (input.categoryName ?? input.category_name) !== 'string') errors.categoryName = 'Category name must be a string.'
  else if (!categoryName) errors.categoryName = 'Category name is required.'
  else if (categoryName.length > CATEGORY_NAME_MAX) errors.categoryName = `Category name must not exceed ${CATEGORY_NAME_MAX} characters.`

  if (typeof rawDescription !== 'string') errors.description = 'Description must be a string.'
  else if (description.length > DESCRIPTION_MAX) errors.description = `Description must not exceed ${DESCRIPTION_MAX} characters.`

  if (typeof (input.shelfLocation ?? input.shelf_location) !== 'string') errors.shelfLocation = 'Shelf location must be a string.'
  else if (!shelfLocation) errors.shelfLocation = 'Shelf location is required.'
  else if (shelfLocation.length > SHELF_LOCATION_MAX) errors.shelfLocation = `Shelf location must not exceed ${SHELF_LOCATION_MAX} characters.`

  const rawCompartments = input.shelfCompartments ?? input.shelf_compartments
  let shelfCompartments: CategoryCompartment[] = []

  if (rawCompartments !== undefined) {
    if (!Array.isArray(rawCompartments) || rawCompartments.length === 0) {
      errors.shelfCompartments = 'Select at least one compartment.'
    } else {
      const seen = new Set<string>()
      for (const item of rawCompartments) {
        if (!item || typeof item !== 'object') {
          errors.shelfCompartments = 'Choose valid shelf compartments.'
          break
        }
        const entry = item as Record<string, unknown>
        const column = Number(entry.column ?? entry.shelfColumn ?? entry.shelf_column)
        const row = Number(entry.row ?? entry.shelfRow ?? entry.shelf_row)
        if (!Number.isSafeInteger(column) || column < 1 || column > 12) {
          errors.shelfColumn = 'Shelf column must be between 1 and 12.'
          break
        }
        if (!Number.isSafeInteger(row) || row < 1 || row > 12) {
          errors.shelfRow = 'Shelf row must be between 1 and 12.'
          break
        }
        const key = `${column}:${row}`
        if (!seen.has(key)) {
          seen.add(key)
          shelfCompartments.push({ column, row })
        }
      }
      if (shelfCompartments.length) {
        shelfCompartments.sort((a, b) => (a.column - b.column) || (a.row - b.row))
        shelfColumn = shelfCompartments[0].column
        shelfRow = shelfCompartments[0].row
      }
    }
  } else {
    if (!Number.isSafeInteger(shelfColumn) || shelfColumn < 1 || shelfColumn > 12) errors.shelfColumn = 'Shelf column must be between 1 and 12.'
    if (!Number.isSafeInteger(shelfRow) || shelfRow < 1 || shelfRow > 12) errors.shelfRow = 'Shelf row must be between 1 and 12.'
    if (!errors.shelfColumn && !errors.shelfRow) {
      shelfCompartments = [{ column: shelfColumn, row: shelfRow }]
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    data: { categoryName, description, shelfLocation, shelfColumn, shelfRow, shelfCompartments },
    errors,
  }
}

export function parseCategoryId(value: unknown, field = 'categoryId') {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1) return { value: null, error: `${field} must be a positive integer.` }
  return { value: parsed, error: null }
}
