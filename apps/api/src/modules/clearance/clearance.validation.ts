import { HttpError } from '../../core/http-error.ts'

export function positiveId(value: unknown, label = 'ID') {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new HttpError(422, 'CLEARANCE_ID_INVALID', `${label} is invalid.`)
  return parsed
}

export function validateOverride(body: unknown) {
  const input = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const status = String(input.status ?? input.override_status ?? '')
  const reason = typeof input.reason === 'string' ? input.reason.trim().replace(/\s+/g, ' ').slice(0, 500) : ''
  const expiresAt = input.expires_at || input.expiresAt ? new Date(String(input.expires_at ?? input.expiresAt)) : null
  const errors: Record<string, string> = {}
  if (!['Cleared', 'Not Cleared'].includes(status)) errors.status = 'Choose Cleared or Not Cleared.'
  if (reason.length < 10) errors.reason = 'A documented reason of at least 10 characters is required.'
  if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date())) errors.expires_at = 'Expiration must be a future date and time.'
  if (Object.keys(errors).length) throw new HttpError(422, 'CLEARANCE_OVERRIDE_INVALID', 'Please correct the override fields.', { errors })
  return { status: status as 'Cleared' | 'Not Cleared', reason, expiresAt }
}

export function validateRevocation(body: unknown) {
  const input = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const reason = typeof input.reason === 'string' ? input.reason.trim().replace(/\s+/g, ' ').slice(0, 500) : ''
  if (reason.length < 10) throw new HttpError(422, 'CLEARANCE_REVOCATION_INVALID', 'A revocation reason of at least 10 characters is required.')
  return { reason }
}

export function validateLostDecision(body: unknown) {
  const input = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const status = String(input.status ?? '')
  const notes = typeof input.notes === 'string' ? input.notes.trim().replace(/\s+/g, ' ').slice(0, 500) : ''
  const replacementCharge = input.replacement_charge === undefined || input.replacement_charge === null || input.replacement_charge === ''
    ? null : Number(input.replacement_charge)
  if (!['Confirmed', 'Rejected'].includes(status)) throw new HttpError(422, 'LOST_BOOK_DECISION_INVALID', 'Choose Confirmed or Rejected.')
  // Pay the book price, replace the copy, or apply an enabled custom settlement option.
  const resolution = input.resolution === undefined || input.resolution === null || input.resolution === '' ? 'Pay' : String(input.resolution)
  if (!['Pay', 'Replace', 'Custom'].includes(resolution)) throw new HttpError(422, 'LOST_BOOK_RESOLUTION_INVALID', 'Choose a valid lost-book settlement option.')
  const rawCustomId = input.custom_settlement_option_id ?? input.customSettlementOptionId
  const customSettlementOptionId = typeof rawCustomId === 'string' && rawCustomId.trim() ? rawCustomId.trim() : null
  if (status === 'Confirmed' && resolution === 'Custom' && !customSettlementOptionId) {
    throw new HttpError(422, 'LOST_BOOK_CUSTOM_OPTION_REQUIRED', 'Choose a custom settlement option.')
  }
  const rawPrice = input.book_price ?? input.bookPrice
  const bookPrice = rawPrice === undefined || rawPrice === null || rawPrice === '' ? replacementCharge : Number(rawPrice)
  if (status === 'Confirmed' && resolution === 'Pay' && bookPrice !== null && (!Number.isFinite(bookPrice) || bookPrice <= 0 || bookPrice > 1_000_000)) {
    throw new HttpError(422, 'LOST_BOOK_CHARGE_INVALID', 'Enter the book price as a positive amount.')
  }
  return {
    status: status as 'Confirmed' | 'Rejected',
    notes: notes || null,
    replacementCharge,
    resolution: resolution as 'Pay' | 'Replace' | 'Custom',
    customSettlementOptionId,
    bookPrice: bookPrice === null ? null : Math.round(bookPrice * 100) / 100,
  }
}
