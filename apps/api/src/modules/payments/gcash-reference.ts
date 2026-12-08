import type { Pool, PoolConnection, RowDataPacket } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'

type Executor = Pick<Pool | PoolConnection, 'execute'>

export type GcashReferenceAvailability = {
  reference: string
  available: boolean
  status: 'Available' | 'Pending' | 'Recorded'
  message: string
}

const GCASH_REFERENCE_REGEX = /^[0-9]{13}$/
const PH_MOBILE_REGEX = /^09[0-9]{9}$/

export function parseGcashReference(value: unknown): string {
  if (typeof value !== 'string' || !GCASH_REFERENCE_REGEX.test(value)) {
    throw new HttpError(422, 'GCASH_REFERENCE_INVALID', 'Enter a 13-digit GCash reference number.')
  }
  return value
}

export function parseOptionalMobile(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') {
    throw new HttpError(422, 'GCASH_MOBILE_INVALID', 'Enter a valid 11-digit mobile number starting with 09.')
  }
  const trimmed = value.trim()
  if (!trimmed) return null
  if (!PH_MOBILE_REGEX.test(trimmed)) {
    throw new HttpError(422, 'GCASH_MOBILE_INVALID', 'Enter a valid 11-digit mobile number starting with 09.')
  }
  return trimmed
}

/** Serialize cross-table GCash reference checks and writes within the current Postgres transaction. */
export async function lockGcashReference(q: Executor, reference: string): Promise<void> {
  await q.execute('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [`gcash-ref:${reference}`])
}

export async function checkGcashReferenceAvailability(
  q: Executor,
  rawReference: string,
  excludeSubmissionId?: string,
): Promise<GcashReferenceAvailability> {
  const reference = parseGcashReference(rawReference)

  const [recorded] = await q.execute<RowDataPacket[]>(
    `SELECT 1 AS found FROM print_payment_receipts WHERE gcash_reference = ? AND receipt_status = 'Issued'
     UNION ALL
     SELECT 1 AS found FROM fine_payment_receipts WHERE gcash_reference = ? AND receipt_status = 'Issued'
     UNION ALL
     SELECT 1 AS found FROM library_service_cash_payments WHERE gcash_reference = ? AND receipt_status = 'Issued'
     LIMIT 1`,
    [reference, reference, reference],
  )
  if (recorded.length > 0) {
    return {
      reference,
      available: false,
      status: 'Recorded',
      message: 'This 13-digit GCash reference number is already recorded on an issued payment.',
    }
  }

  const pendingSql = excludeSubmissionId
    ? `SELECT 1 AS found FROM gcash_payment_submissions
       WHERE gcash_reference = ? AND review_status = 'Pending' AND submission_id <> ? LIMIT 1`
    : `SELECT 1 AS found FROM gcash_payment_submissions
       WHERE gcash_reference = ? AND review_status = 'Pending' LIMIT 1`
  const pendingParams = excludeSubmissionId ? [reference, excludeSubmissionId] : [reference]
  const [pending] = await q.execute<RowDataPacket[]>(pendingSql, pendingParams)
  if (pending.length > 0) {
    return {
      reference,
      available: false,
      status: 'Pending',
      message: 'This 13-digit GCash reference number is already awaiting staff verification.',
    }
  }

  return {
    reference,
    available: true,
    status: 'Available',
    message: 'Reference number is available.',
  }
}

export async function assertGcashReferenceUnused(
  q: Executor,
  rawReference: string,
  excludeSubmissionId?: string,
): Promise<string> {
  const reference = parseGcashReference(rawReference)
  await lockGcashReference(q, reference)
  const check = await checkGcashReferenceAvailability(q, reference, excludeSubmissionId)
  if (!check.available) {
    throw new HttpError(409, 'GCASH_REFERENCE_DUPLICATE', check.message)
  }
  return reference
}
