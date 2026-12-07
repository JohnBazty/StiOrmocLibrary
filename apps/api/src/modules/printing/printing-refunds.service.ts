import { randomBytes, randomUUID } from 'node:crypto'
import { db, type Pool, type PoolConnection, type RowDataPacket } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { requireLibraryActor } from '../../core/library-permissions.ts'
import { notifyStaffRolesSafe } from '../notifications/transaction-notifications.ts'
import { insertUserNotice, rolePath } from '../notifications/user-notices.ts'
import { parseGcashReference, parseOptionalMobile } from '../payments/gcash-reference.ts'
import { paymentId, positiveId } from '../payments/payments.validation.ts'
import { MAX_PAYMENT_PROOF_BYTES, normalizePaymentProof, paymentProofStorage, type ProofStorage } from './payment-proof.storage.ts'
import { printingPaidSql } from './printing-paid.ts'
import type { PrintingRefundPdfRecord } from './printing-refund.pdf.ts'

export type PrintingRefundActor = { accountId?: number; schoolId?: string; role?: string }
export type PrintingRefundMethod = 'Cash' | 'GCash'
export type PrintingRefundStatus = 'Requested' | 'Approved' | 'Completed' | 'Rejected' | 'Cancelled'

type Executor = Pick<Pool | PoolConnection, 'execute'>

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const VALID_STATUSES = new Set<string>(['all', 'Requested', 'Approved', 'Completed', 'Rejected', 'Cancelled'])
const VALID_METHODS = new Set<string>(['all', 'Cash', 'GCash'])

export function maskPhMobile(mobile: string | null | undefined): string | null {
  if (!mobile) return null
  const clean = String(mobile).trim()
  if (clean.length < 6) return '•••'
  return `${clean.slice(0, 2)}•• ••• ${clean.slice(-4)}`
}

function parseUuid(value: unknown, code: string, message: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!UUID_REGEX.test(text)) throw new HttpError(422, code, message)
  return text
}

function parseMethod(value: unknown): PrintingRefundMethod {
  if (value === 'Cash' || value === 'GCash') return value
  throw new HttpError(422, 'PRINT_REFUND_METHOD_INVALID', 'Choose Cash or GCash for the refund method.')
}

function parseText(value: unknown, min: number, max: number, required: boolean, code: string, label: string): string | null {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(422, code, `Enter ${label} (${min}-${max} characters).`)
    return null
  }
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) {
    if (required) throw new HttpError(422, code, `Enter ${label} (${min}-${max} characters).`)
    return null
  }
  if (text.length < min || text.length > max || CONTROL_CHAR_REGEX.test(text)) {
    throw new HttpError(422, code, `Enter ${label} (${min}-${max} characters).`)
  }
  return text
}

function parseBool(value: unknown): boolean {
  return value === true || value === 'true' || value === '1' || value === 1
}

function manilaDateStamp(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(now)
    .replaceAll('-', '')
}

function generateRefundNumber(now = new Date()): string {
  return `RF-${manilaDateStamp(now)}-${randomBytes(3).toString('hex').toUpperCase()}`
}

function toCentavos(value: unknown): bigint {
  const numeric = Number(value ?? 0)
  if (!Number.isFinite(numeric) || numeric <= 0) return 0n
  return BigInt(Math.round(numeric * 100))
}

function centavosToPhp(centavos: bigint): number {
  const safe = centavos < 0n ? 0n : centavos
  return Number(safe) / 100
}

function mapRefundRow(row: RowDataPacket, revealMobile: boolean) {
  const rawMobile = row.recipient_gcash_mobile ? String(row.recipient_gcash_mobile) : null
  return {
    refundId: String(row.refund_id),
    refundNumber: row.refund_number ? String(row.refund_number) : null,
    requestId: Number(row.request_id),
    userId: Number(row.user_id),
    requestedByAccountId: Number(row.requested_by_account_id),
    initiatedBy: String(row.initiated_by) as 'Borrower' | 'Librarian',
    refundMethod: String(row.refund_method) as PrintingRefundMethod,
    refundAmountPhp: Number(row.refund_amount_php),
    reason: String(row.reason),
    recipientGcashName: row.recipient_gcash_name ? String(row.recipient_gcash_name) : null,
    recipientGcashMobileMasked: maskPhMobile(rawMobile),
    ...(revealMobile ? { recipientGcashMobile: rawMobile } : {}),
    refundStatus: String(row.refund_status) as PrintingRefundStatus,
    reviewedByUserId: row.reviewed_by_user_id != null ? Number(row.reviewed_by_user_id) : null,
    reviewedByName: row.reviewed_by_name ? String(row.reviewed_by_name) : null,
    reviewedAt: row.reviewed_at ?? null,
    reviewNote: row.review_note ? String(row.review_note) : null,
    completedByUserId: row.completed_by_user_id != null ? Number(row.completed_by_user_id) : null,
    completedByName: row.completed_by_name ? String(row.completed_by_name) : null,
    completedAt: row.completed_at ?? null,
    completionNote: row.completion_note ? String(row.completion_note) : null,
    gcashRefundReference: row.gcash_refund_reference ? String(row.gcash_refund_reference) : null,
    hasProofImage: Boolean(row.proof_storage_key),
    version: Number(row.version),
    studentName: row.student_name ? String(row.student_name) : null,
    schoolId: row.school_id ? String(row.school_id) : null,
    fileName: row.file_name ? String(row.file_name) : null,
    jobStatus: row.job_status ? String(row.job_status) : null,
    paymentStatus: row.payment_status ? String(row.payment_status) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const REFUND_SELECT = `
  SELECT r.*,
    u.full_name AS student_name,
    u.school_id AS school_id,
    u.user_role AS user_role,
    pr.file_name AS file_name,
    pr.job_status AS job_status,
    pr.payment_status AS payment_status,
    rev.full_name AS reviewed_by_name,
    comp.full_name AS completed_by_name
  FROM print_payment_refunds r
  JOIN users u ON u.user_id = r.user_id
  JOIN print_requests pr ON pr.request_id = r.request_id
  LEFT JOIN users rev ON rev.user_id = r.reviewed_by_user_id
  LEFT JOIN users comp ON comp.user_id = r.completed_by_user_id`

async function resolveBorrowerActor(q: Executor, actor: PrintingRefundActor) {
  if (!['Student', 'Faculty'].includes(String(actor.role))) {
    throw new HttpError(403, 'PRINT_REFUND_BORROWER_ONLY', 'Use a Student or Faculty account for borrower refund actions.')
  }
  const accountId = positiveId(actor.accountId)
  const [rows] = await q.execute<RowDataPacket[]>(
    `SELECT a.account_id, a.user_id, u.user_role, u.full_name, u.school_id
     FROM accounts a
     JOIN users u ON u.user_id = a.user_id
     WHERE a.account_id = ? AND a.role = ? AND a.account_status = 'Active' AND u.account_status = 'Active'
     LIMIT 1`,
    [accountId, actor.role],
  )
  if (!rows[0]) throw new HttpError(401, 'PRINT_REFUND_AUTH_REQUIRED', 'Sign in again to continue.')
  return {
    accountId: Number(rows[0].account_id),
    userId: Number(rows[0].user_id),
    userRole: String(rows[0].user_role),
    fullName: String(rows[0].full_name),
    schoolId: String(rows[0].school_id),
  }
}

async function resolveLibrarianActor(q: Executor, actor: PrintingRefundActor) {
  const accountId = positiveId(actor.accountId)
  await requireLibraryActor(q, accountId, 'library.manage')
  const [rows] = await q.execute<RowDataPacket[]>(
    `SELECT a.account_id, a.user_id, u.full_name
     FROM accounts a
     JOIN users u ON u.user_id = a.user_id
     WHERE a.account_id = ? AND a.account_status = 'Active' AND u.account_status = 'Active'
     LIMIT 1`,
    [accountId],
  )
  if (!rows[0]) throw new HttpError(403, 'PRINT_REFUND_FORBIDDEN', 'Only an active Librarian can manage printing refunds.')
  return {
    accountId: Number(rows[0].account_id),
    userId: Number(rows[0].user_id),
    fullName: String(rows[0].full_name),
  }
}

async function computeNetPaidCentavos(q: Executor, requestId: number): Promise<bigint> {
  const [paidRows] = await q.execute<RowDataPacket[]>(
    `SELECT ${printingPaidSql('pr')} AS paid,
       COALESCE((
         SELECT SUM(r.refund_amount_php)
         FROM print_payment_refunds r
         WHERE r.request_id = pr.request_id AND r.refund_status = 'Completed'
       ), 0) AS refunded
     FROM print_requests pr
     WHERE pr.request_id = ?`,
    [requestId],
  )
  const paid = toCentavos(paidRows[0]?.paid ?? 0)
  const refunded = toCentavos(paidRows[0]?.refunded ?? 0)
  return paid > refunded ? paid - refunded : 0n
}

async function assertGcashRefundReferenceUnused(q: Executor, rawRef: unknown): Promise<string> {
  const ref = parseGcashReference(rawRef)
  await q.execute('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [`gcash-refund-ref:${ref}`])
  const [existing] = await q.execute<RowDataPacket[]>(
    `SELECT 1 FROM print_payment_refunds WHERE gcash_refund_reference = ? AND refund_status = 'Completed' LIMIT 1`,
    [ref],
  )
  if (existing.length > 0) {
    throw new HttpError(409, 'GCASH_REFUND_REFERENCE_DUPLICATE', 'This 13-digit GCash refund reference number is already recorded on a completed refund.')
  }
  return ref
}

async function storeNormalizedProof(storage: ProofStorage, file?: Express.Multer.File) {
  const normalized = await normalizePaymentProof(file)
  if (normalized.contents.length > MAX_PAYMENT_PROOF_BYTES) {
    throw new HttpError(422, 'PAYMENT_PROOF_TOO_LARGE', 'Use a smaller receipt image (maximum 3 MB).')
  }
  const key = `payment-proofs/${randomUUID()}.png`
  await storage.put(key, normalized.contents)
  return {
    storageKey: key,
    mimeType: normalized.mimeType,
    byteSize: normalized.contents.length,
    sha256: normalized.sha256,
  }
}

export function createPrintingRefundsService(database: Pool = db, storage: ProofStorage = paymentProofStorage) {
  async function loadMappedRefund(q: Executor, refundId: string, revealMobile: boolean) {
    const [rows] = await q.execute<RowDataPacket[]>(`${REFUND_SELECT} WHERE r.refund_id = ? LIMIT 1`, [refundId])
    if (!rows[0]) throw new HttpError(404, 'PRINT_REFUND_NOT_FOUND', 'The printing refund record was not found.')
    return { mapped: mapRefundRow(rows[0], revealMobile), raw: rows[0] }
  }

  return {
    async borrowerRequestRefund(actor: PrintingRefundActor, requestIdValue: unknown, body: Record<string, unknown>) {
      const requestId = positiveId(requestIdValue)
      const refundMethod = parseMethod(body.refundMethod ?? body.refund_method)
      const reason = parseText(body.reason, 10, 1000, true, 'PRINT_REFUND_REASON_INVALID', 'a refund reason')!
      const requestKey = paymentId(body.requestKey ?? body.request_key)
      let recipientGcashName: string | null = null
      let recipientGcashMobile: string | null = null
      if (refundMethod === 'GCash') {
        recipientGcashName = parseText(
          body.recipientGcashName ?? body.recipient_gcash_name,
          1,
          120,
          true,
          'PRINT_REFUND_GCASH_NAME_INVALID',
          'the recipient GCash account name',
        )
        recipientGcashMobile = parseOptionalMobile(body.recipientGcashMobile ?? body.recipient_gcash_mobile)
        if (!recipientGcashMobile) {
          throw new HttpError(422, 'GCASH_MOBILE_INVALID', 'Enter a valid 11-digit GCash mobile number starting with 09.')
        }
      }

      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const borrower = await resolveBorrowerActor(connection, actor)

        const [retryRows] = await connection.execute<RowDataPacket[]>(
          `SELECT refund_id, request_id FROM print_payment_refunds WHERE requested_by_account_id = ? AND request_key = ? LIMIT 1`,
          [borrower.accountId, requestKey],
        )
        if (retryRows[0]) {
          if (Number(retryRows[0].request_id) !== requestId) {
            throw new HttpError(409, 'PRINT_REFUND_KEY_REUSED', 'This request key was already used for another refund.')
          }
          const existing = await loadMappedRefund(connection, String(retryRows[0].refund_id), true)
          await connection.commit()
          return existing.mapped
        }

        const [reqRows] = await connection.execute<RowDataPacket[]>(
          `SELECT pr.request_id, pr.user_id, pr.file_name, pr.job_status, pr.payment_status
           FROM print_requests pr
           WHERE pr.request_id = ? FOR UPDATE OF pr`,
          [requestId],
        )
        const printReq = reqRows[0]
        if (!printReq || Number(printReq.user_id) !== borrower.userId) {
          throw new HttpError(404, 'PRINT_REQUEST_NOT_FOUND', 'The print request was not found.')
        }
        if (String(printReq.job_status) !== 'Pending') {
          throw new HttpError(
            409,
            'PRINT_REFUND_ALREADY_STARTED',
            'Printing has already started. Speak with the Librarian at the counter if there was an issue with your printout.',
          )
        }

        const netPaid = await computeNetPaidCentavos(connection, requestId)
        if (netPaid <= 0n) {
          throw new HttpError(422, 'PRINT_REFUND_NO_PAID_BALANCE', 'Only paid print requests can be refunded.')
        }

        const [openRows] = await connection.execute<RowDataPacket[]>(
          `SELECT refund_id FROM print_payment_refunds WHERE request_id = ? AND refund_status IN ('Requested', 'Approved') LIMIT 1`,
          [requestId],
        )
        if (openRows[0]) {
          throw new HttpError(409, 'PRINT_REFUND_ALREADY_OPEN', 'A refund request is already open for this print job.')
        }

        const refundAmountPhp = centavosToPhp(netPaid)
        const [inserted] = await connection.execute<RowDataPacket[]>(
          `INSERT INTO print_payment_refunds (
             request_id, user_id, requested_by_account_id, initiated_by, refund_method, refund_amount_php,
             reason, recipient_gcash_name, recipient_gcash_mobile, refund_status, request_key
           ) VALUES (?, ?, ?, 'Borrower', ?, ?, ?, ?, ?, 'Requested', ?)
           RETURNING refund_id`,
          [
            requestId,
            borrower.userId,
            borrower.accountId,
            refundMethod,
            refundAmountPhp.toFixed(2),
            reason,
            recipientGcashName,
            recipientGcashMobile,
            requestKey,
          ],
        )
        const refundId = String((inserted as unknown as { rows?: RowDataPacket[] }).rows?.[0]?.refund_id ?? inserted[0]?.refund_id)

        await connection.execute(
          `INSERT INTO print_payment_refund_events (refund_id, actor_account_id, event_type, details)
           VALUES (?, ?, 'Requested', ?::jsonb)`,
          [refundId, borrower.accountId, JSON.stringify({ refundMethod, refundAmountPhp, initiatedBy: 'Borrower' })],
        )

        await notifyStaffRolesSafe(connection, {
          key: `print-refund:${refundId}:requested`,
          title: 'Printing refund requested — do not print',
          body: `${borrower.fullName} requested a ${refundMethod} refund of PHP ${refundAmountPhp.toFixed(2)} for Request #${requestId} (${String(printReq.file_name)}). Printing is held until reviewed.`,
          type: 'Printing Update',
          sourceType: 'Print Request',
          sourceId: requestId,
          personUserId: borrower.userId,
          librarianPath: '/librarian/printing',
          staffPath: '/staff/printing',
          priority: 'Important',
        })

        const result = await loadMappedRefund(connection, refundId, true)
        await connection.commit()
        return result.mapped
      } catch (error) {
        await connection.rollback()
        throw error
      } finally {
        connection.release()
      }
    },

    async borrowerCancelRefund(actor: PrintingRefundActor, refundIdValue: unknown) {
      const refundId = parseUuid(refundIdValue, 'PRINT_REFUND_INVALID', 'The printing refund ID is invalid.')
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const borrower = await resolveBorrowerActor(connection, actor)
        const [rows] = await connection.execute<RowDataPacket[]>(
          `SELECT refund_id, user_id, refund_status FROM print_payment_refunds WHERE refund_id = ? FOR UPDATE`,
          [refundId],
        )
        const row = rows[0]
        if (!row || Number(row.user_id) !== borrower.userId) {
          throw new HttpError(404, 'PRINT_REFUND_NOT_FOUND', 'The printing refund request was not found.')
        }
        if (String(row.refund_status) !== 'Requested') {
          throw new HttpError(409, 'PRINT_REFUND_CANNOT_CANCEL', 'Only pending refund requests can be cancelled.')
        }

        await connection.execute(
          `UPDATE print_payment_refunds SET refund_status = 'Cancelled', version = version + 1, updated_at = NOW() WHERE refund_id = ?`,
          [refundId],
        )
        await connection.execute(
          `INSERT INTO print_payment_refund_events (refund_id, actor_account_id, event_type, details)
           VALUES (?, ?, 'Cancelled', '{}'::jsonb)`,
          [refundId, borrower.accountId],
        )
        const result = await loadMappedRefund(connection, refundId, true)
        await connection.commit()
        return result.mapped
      } catch (error) {
        await connection.rollback()
        throw error
      } finally {
        connection.release()
      }
    },

    async librarianListRefunds(actor: PrintingRefundActor, query: Record<string, unknown>) {
      const status = String(query.status ?? 'all')
      const method = String(query.method ?? 'all')
      if (!VALID_STATUSES.has(status)) throw new HttpError(422, 'PRINT_REFUND_STATUS_INVALID', 'Select a valid refund status filter.')
      if (!VALID_METHODS.has(method)) throw new HttpError(422, 'PRINT_REFUND_METHOD_INVALID', 'Select a valid refund method filter.')
      const search = String(query.search ?? '').trim().slice(0, 100)
      const page = Math.max(1, Math.trunc(Number(query.page) || 1))
      const limit = Math.min(100, Math.max(1, Math.trunc(Number(query.limit) || 25)))
      const offset = (page - 1) * limit

      await resolveLibrarianActor(database, actor)

      const clauses = ['1=1']
      const params: unknown[] = []
      if (status !== 'all') {
        clauses.push('r.refund_status = ?')
        params.push(status)
      }
      if (method !== 'all') {
        clauses.push('r.refund_method = ?')
        params.push(method)
      }
      if (search) {
        const needle = `%${search}%`
        clauses.push(
          `(u.full_name ILIKE ? OR u.school_id ILIKE ? OR pr.file_name ILIKE ? OR COALESCE(r.refund_number,'') ILIKE ? OR COALESCE(r.gcash_refund_reference,'') ILIKE ? OR CAST(r.request_id AS TEXT) ILIKE ?)`,
        )
        params.push(needle, needle, needle, needle, needle, needle)
      }

      const whereSql = clauses.join(' AND ')
      const [counts] = await database.execute<RowDataPacket[]>(
        `SELECT COUNT(*)::int AS total
         FROM print_payment_refunds r
         JOIN users u ON u.user_id = r.user_id
         JOIN print_requests pr ON pr.request_id = r.request_id
         WHERE ${whereSql}`,
        params,
      )
      const [rows] = await database.execute<RowDataPacket[]>(
        `${REFUND_SELECT}
         WHERE ${whereSql}
         ORDER BY CASE WHEN r.refund_status IN ('Requested', 'Approved') THEN 0 ELSE 1 END, r.created_at DESC
         LIMIT ${limit} OFFSET ${offset}`,
        params,
      )
      const total = Number(counts[0]?.total ?? 0)
      return {
        items: rows.map((row) => mapRefundRow(row, false)),
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      }
    },

    async librarianGetRefund(actor: PrintingRefundActor, refundIdValue: unknown) {
      const refundId = parseUuid(refundIdValue, 'PRINT_REFUND_INVALID', 'The printing refund ID is invalid.')
      await resolveLibrarianActor(database, actor)
      const { mapped } = await loadMappedRefund(database, refundId, true)
      const [events] = await database.execute<RowDataPacket[]>(
        `SELECT e.event_id, e.event_type, e.details, e.created_at, u.full_name AS actor_name
         FROM print_payment_refund_events e
         JOIN accounts a ON a.account_id = e.actor_account_id
         JOIN users u ON u.user_id = a.user_id
         WHERE e.refund_id = ?
         ORDER BY e.event_id ASC`,
        [refundId],
      )
      return {
        ...mapped,
        events: events.map((ev) => ({
          eventId: Number(ev.event_id),
          eventType: String(ev.event_type),
          details: ev.details,
          actorName: String(ev.actor_name),
          createdAt: ev.created_at,
        })),
      }
    },

    async librarianInitiateRefund(
      actor: PrintingRefundActor,
      requestIdValue: unknown,
      body: Record<string, unknown>,
      proofFile?: Express.Multer.File,
    ) {
      const requestId = positiveId(requestIdValue)
      const refundMethod = parseMethod(body.refundMethod ?? body.refund_method)
      const reason = parseText(body.reason, 10, 1000, true, 'PRINT_REFUND_REASON_INVALID', 'a refund reason')!
      const requestKey = paymentId(body.requestKey ?? body.request_key)
      const completeNow = parseBool(body.completeNow ?? body.complete_now)
      const note = parseText(body.note ?? body.completionNote ?? body.completion_note, 1, 500, false, 'PRINT_REFUND_NOTE_INVALID', 'a refund note')

      let recipientGcashName: string | null = null
      let recipientGcashMobile: string | null = null
      if (refundMethod === 'GCash') {
        recipientGcashName = parseText(
          body.recipientGcashName ?? body.recipient_gcash_name,
          1,
          120,
          true,
          'PRINT_REFUND_GCASH_NAME_INVALID',
          'the recipient GCash account name',
        )
        recipientGcashMobile = parseOptionalMobile(body.recipientGcashMobile ?? body.recipient_gcash_mobile)
        if (!recipientGcashMobile) {
          throw new HttpError(422, 'GCASH_MOBILE_INVALID', 'Enter a valid 11-digit GCash mobile number starting with 09.')
        }
      }

      let storedProof: Awaited<ReturnType<typeof storeNormalizedProof>> | null = null
      if (completeNow && refundMethod === 'GCash') {
        parseGcashReference(body.gcashRefundReference ?? body.gcash_refund_reference)
        storedProof = await storeNormalizedProof(storage, proofFile)
      }

      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const librarian = await resolveLibrarianActor(connection, actor)

        const [retryRows] = await connection.execute<RowDataPacket[]>(
          `SELECT refund_id, request_id FROM print_payment_refunds WHERE requested_by_account_id = ? AND request_key = ? LIMIT 1`,
          [librarian.accountId, requestKey],
        )
        if (retryRows[0]) {
          if (Number(retryRows[0].request_id) !== requestId) {
            throw new HttpError(409, 'PRINT_REFUND_KEY_REUSED', 'This request key was already used for another refund.')
          }
          if (storedProof) await storage.remove(storedProof.storageKey).catch(() => undefined)
          const existing = await loadMappedRefund(connection, String(retryRows[0].refund_id), true)
          await connection.commit()
          return existing.mapped
        }

        const [reqRows] = await connection.execute<RowDataPacket[]>(
          `SELECT pr.request_id, pr.user_id, pr.file_name, pr.job_status, pr.payment_status, u.user_role
           FROM print_requests pr
           JOIN users u ON u.user_id = pr.user_id
           WHERE pr.request_id = ? FOR UPDATE OF pr`,
          [requestId],
        )
        const printReq = reqRows[0]
        if (!printReq) throw new HttpError(404, 'PRINT_REQUEST_NOT_FOUND', 'The print request was not found.')
        const jobStatus = String(printReq.job_status)
        if (jobStatus === 'Completed') {
          throw new HttpError(409, 'PRINT_REFUND_COMPLETED_JOB', 'Refunds are not allowed once a print job is already completed and claimed.')
        }
        if (jobStatus === 'Cancelled') {
          throw new HttpError(409, 'PRINT_REFUND_CANCELLED_JOB', 'This print job is already cancelled.')
        }

        const netPaid = await computeNetPaidCentavos(connection, requestId)
        if (netPaid <= 0n) {
          throw new HttpError(422, 'PRINT_REFUND_NO_PAID_BALANCE', 'Only paid print requests can be refunded.')
        }

        const [openRows] = await connection.execute<RowDataPacket[]>(
          `SELECT refund_id FROM print_payment_refunds WHERE request_id = ? AND refund_status IN ('Requested', 'Approved') LIMIT 1`,
          [requestId],
        )
        if (openRows[0]) {
          throw new HttpError(409, 'PRINT_REFUND_ALREADY_OPEN', 'A refund request is already open for this print job.')
        }

        const refundAmountPhp = centavosToPhp(netPaid)
        const gcashRef =
          completeNow && refundMethod === 'GCash'
            ? await assertGcashRefundReferenceUnused(connection, body.gcashRefundReference ?? body.gcash_refund_reference)
            : null
        const refundNumber = completeNow ? generateRefundNumber() : null

        const [inserted] = await connection.execute<RowDataPacket[]>(
          completeNow
            ? `INSERT INTO print_payment_refunds (
                 refund_number, request_id, user_id, requested_by_account_id, initiated_by, refund_method, refund_amount_php,
                 reason, recipient_gcash_name, recipient_gcash_mobile, refund_status,
                 reviewed_by_user_id, reviewed_at, review_note,
                 completed_by_user_id, completed_at, completion_note,
                 gcash_refund_reference, proof_storage_key, proof_mime_type, proof_byte_size, proof_sha256, request_key
               ) VALUES (?, ?, ?, ?, 'Librarian', ?, ?, ?, ?, ?, 'Completed', ?, NOW(), ?, ?, NOW(), ?, ?, ?, ?, ?, ?, ?)
               RETURNING refund_id`
            : `INSERT INTO print_payment_refunds (
                 request_id, user_id, requested_by_account_id, initiated_by, refund_method, refund_amount_php,
                 reason, recipient_gcash_name, recipient_gcash_mobile, refund_status,
                 reviewed_by_user_id, reviewed_at, review_note, request_key
               ) VALUES (?, ?, ?, 'Librarian', ?, ?, ?, ?, ?, 'Approved', ?, NOW(), ?, ?)
               RETURNING refund_id`,
          completeNow
            ? [
                refundNumber,
                requestId,
                Number(printReq.user_id),
                librarian.accountId,
                refundMethod,
                refundAmountPhp.toFixed(2),
                reason,
                recipientGcashName,
                recipientGcashMobile,
                librarian.userId,
                note,
                librarian.userId,
                note,
                gcashRef,
                storedProof?.storageKey ?? null,
                storedProof?.mimeType ?? null,
                storedProof?.byteSize ?? null,
                storedProof?.sha256 ?? null,
                requestKey,
              ]
            : [
                requestId,
                Number(printReq.user_id),
                librarian.accountId,
                refundMethod,
                refundAmountPhp.toFixed(2),
                reason,
                recipientGcashName,
                recipientGcashMobile,
                librarian.userId,
                note,
                requestKey,
              ],
        )
        const refundId = String((inserted as unknown as { rows?: RowDataPacket[] }).rows?.[0]?.refund_id ?? inserted[0]?.refund_id)

        await connection.execute(
          `INSERT INTO print_payment_refund_events (refund_id, actor_account_id, event_type, details)
           VALUES (?, ?, 'Requested', ?::jsonb)`,
          [refundId, librarian.accountId, JSON.stringify({ refundMethod, refundAmountPhp, initiatedBy: 'Librarian' })],
        )
        await connection.execute(
          `INSERT INTO print_payment_refund_events (refund_id, actor_account_id, event_type, details)
           VALUES (?, ?, 'Approved', ?::jsonb)`,
          [refundId, librarian.accountId, JSON.stringify({ note })],
        )

        const borrowerPath = rolePath(String(printReq.user_role), 'printing') ?? '/student/printing'
        if (completeNow) {
          await connection.execute(
            `UPDATE print_requests
             SET job_status = 'Cancelled', cancelled_at = NOW(), cancelled_reason = 'Refunded',
                 payment_status = 'Refunded', updated_at = NOW(), row_version = row_version + 1
             WHERE request_id = ?`,
            [requestId],
          )
          await connection.execute(
            `INSERT INTO print_status_history (request_id, from_status, to_status, changed_by_user_id, reason)
             VALUES (?, ?, 'Cancelled', ?, 'Refunded')`,
            [requestId, jobStatus, librarian.userId],
          )
          await connection.execute(
            `INSERT INTO print_payment_refund_events (refund_id, actor_account_id, event_type, details)
             VALUES (?, ?, 'Completed', ?::jsonb)`,
            [refundId, librarian.accountId, JSON.stringify({ refundNumber, gcashRefundReference: gcashRef, note })],
          )
          await insertUserNotice(connection, {
            userId: Number(printReq.user_id),
            title: 'Printing refund completed',
            body: `Refund ${refundNumber}: PHP ${refundAmountPhp.toFixed(2)} returned via ${refundMethod}${gcashRef ? ` (Ref. ${gcashRef})` : ''} for ${String(printReq.file_name)}.`,
            triggerType: 'Printing Update',
            sourceType: 'Print Request',
            sourceId: requestId,
            actionPath: borrowerPath,
            priority: 'Important',
            dedupeKey: `print-refund:${refundId}:completed`,
          })
        } else {
          await insertUserNotice(connection, {
            userId: Number(printReq.user_id),
            title: 'Printing refund approved',
            body: `Your ${refundMethod} refund of PHP ${refundAmountPhp.toFixed(2)} for ${String(printReq.file_name)} was approved and is awaiting payout.`,
            triggerType: 'Printing Update',
            sourceType: 'Print Request',
            sourceId: requestId,
            actionPath: borrowerPath,
            priority: 'Important',
            dedupeKey: `print-refund:${refundId}:approved`,
          })
        }

        const result = await loadMappedRefund(connection, refundId, true)
        await connection.commit()
        return result.mapped
      } catch (error) {
        await connection.rollback()
        if (storedProof) await storage.remove(storedProof.storageKey).catch(() => undefined)
        throw error
      } finally {
        connection.release()
      }
    },

    async librarianApproveRefund(actor: PrintingRefundActor, refundIdValue: unknown, body: Record<string, unknown> = {}) {
      const refundId = parseUuid(refundIdValue, 'PRINT_REFUND_INVALID', 'The printing refund ID is invalid.')
      const note = parseText(body.note ?? body.reviewNote ?? body.review_note, 1, 500, false, 'PRINT_REFUND_NOTE_INVALID', 'an approval note')
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const librarian = await resolveLibrarianActor(connection, actor)
        const [rows] = await connection.execute<RowDataPacket[]>(
          `SELECT r.refund_id, r.request_id, r.user_id, r.refund_status, r.refund_method, r.refund_amount_php,
                  pr.job_status, pr.file_name, u.user_role
           FROM print_payment_refunds r
           JOIN print_requests pr ON pr.request_id = r.request_id
           JOIN users u ON u.user_id = r.user_id
           WHERE r.refund_id = ? FOR UPDATE OF r, pr`,
          [refundId],
        )
        const row = rows[0]
        if (!row) throw new HttpError(404, 'PRINT_REFUND_NOT_FOUND', 'The printing refund request was not found.')
        if (String(row.refund_status) !== 'Requested') {
          throw new HttpError(409, 'PRINT_REFUND_STATE_INVALID', 'Only pending refund requests can be approved.')
        }
        if (String(row.job_status) === 'Completed') {
          throw new HttpError(409, 'PRINT_REFUND_COMPLETED_JOB', 'A completed print job cannot be refunded.')
        }

        await connection.execute(
          `UPDATE print_payment_refunds
           SET refund_status = 'Approved', reviewed_by_user_id = ?, reviewed_at = NOW(), review_note = ?,
               version = version + 1, updated_at = NOW()
           WHERE refund_id = ?`,
          [librarian.userId, note, refundId],
        )
        await connection.execute(
          `INSERT INTO print_payment_refund_events (refund_id, actor_account_id, event_type, details)
           VALUES (?, ?, 'Approved', ?::jsonb)`,
          [refundId, librarian.accountId, JSON.stringify({ note })],
        )
        await insertUserNotice(connection, {
          userId: Number(row.user_id),
          title: 'Printing refund approved',
          body: `Your ${String(row.refund_method)} refund of PHP ${Number(row.refund_amount_php).toFixed(2)} for ${String(row.file_name)} was approved.${note ? ` Note: ${note}` : ''}`,
          triggerType: 'Printing Update',
          sourceType: 'Print Request',
          sourceId: Number(row.request_id),
          actionPath: rolePath(String(row.user_role), 'printing') ?? '/student/printing',
          priority: 'Important',
          dedupeKey: `print-refund:${refundId}:approved`,
        })

        const result = await loadMappedRefund(connection, refundId, true)
        await connection.commit()
        return result.mapped
      } catch (error) {
        await connection.rollback()
        throw error
      } finally {
        connection.release()
      }
    },

    async librarianRejectRefund(actor: PrintingRefundActor, refundIdValue: unknown, body: Record<string, unknown>) {
      const refundId = parseUuid(refundIdValue, 'PRINT_REFUND_INVALID', 'The printing refund ID is invalid.')
      const reason = parseText(body.reason ?? body.reviewNote ?? body.review_note, 10, 1000, true, 'PRINT_REFUND_REASON_INVALID', 'a rejection reason')!
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const librarian = await resolveLibrarianActor(connection, actor)
        const [rows] = await connection.execute<RowDataPacket[]>(
          `SELECT r.refund_id, r.request_id, r.user_id, r.refund_status, pr.file_name, u.user_role
           FROM print_payment_refunds r
           JOIN print_requests pr ON pr.request_id = r.request_id
           JOIN users u ON u.user_id = r.user_id
           WHERE r.refund_id = ? FOR UPDATE OF r`,
          [refundId],
        )
        const row = rows[0]
        if (!row) throw new HttpError(404, 'PRINT_REFUND_NOT_FOUND', 'The printing refund request was not found.')
        if (!['Requested', 'Approved'].includes(String(row.refund_status))) {
          throw new HttpError(409, 'PRINT_REFUND_STATE_INVALID', 'Only open refund requests can be rejected.')
        }

        await connection.execute(
          `UPDATE print_payment_refunds
           SET refund_status = 'Rejected', reviewed_by_user_id = ?, reviewed_at = NOW(), review_note = ?,
               version = version + 1, updated_at = NOW()
           WHERE refund_id = ?`,
          [librarian.userId, reason, refundId],
        )
        await connection.execute(
          `INSERT INTO print_payment_refund_events (refund_id, actor_account_id, event_type, details)
           VALUES (?, ?, 'Rejected', ?::jsonb)`,
          [refundId, librarian.accountId, JSON.stringify({ reason })],
        )
        await insertUserNotice(connection, {
          userId: Number(row.user_id),
          title: 'Printing refund request declined',
          body: `Your printing refund request for ${String(row.file_name)} was declined. Reason: ${reason}`,
          triggerType: 'Printing Update',
          sourceType: 'Print Request',
          sourceId: Number(row.request_id),
          actionPath: rolePath(String(row.user_role), 'printing') ?? '/student/printing',
          priority: 'Important',
          dedupeKey: `print-refund:${refundId}:rejected`,
        })

        const result = await loadMappedRefund(connection, refundId, true)
        await connection.commit()
        return result.mapped
      } catch (error) {
        await connection.rollback()
        throw error
      } finally {
        connection.release()
      }
    },

    async librarianCompleteRefund(
      actor: PrintingRefundActor,
      refundIdValue: unknown,
      body: Record<string, unknown>,
      proofFile?: Express.Multer.File,
    ) {
      const refundId = parseUuid(refundIdValue, 'PRINT_REFUND_INVALID', 'The printing refund ID is invalid.')
      const note = parseText(body.note ?? body.completionNote ?? body.completion_note, 1, 500, false, 'PRINT_REFUND_NOTE_INVALID', 'a completion note')

      let storedProof: Awaited<ReturnType<typeof storeNormalizedProof>> | null = null
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const librarian = await resolveLibrarianActor(connection, actor)
        const [rows] = await connection.execute<RowDataPacket[]>(
          `SELECT r.*, pr.job_status, pr.file_name, u.user_role
           FROM print_payment_refunds r
           JOIN print_requests pr ON pr.request_id = r.request_id
           JOIN users u ON u.user_id = r.user_id
           WHERE r.refund_id = ? FOR UPDATE OF r, pr`,
          [refundId],
        )
        const row = rows[0]
        if (!row) throw new HttpError(404, 'PRINT_REFUND_NOT_FOUND', 'The printing refund request was not found.')
        if (!['Requested', 'Approved'].includes(String(row.refund_status))) {
          throw new HttpError(409, 'PRINT_REFUND_STATE_INVALID', 'Only open refund requests can be completed.')
        }
        if (String(row.job_status) === 'Completed') {
          throw new HttpError(409, 'PRINT_REFUND_COMPLETED_JOB', 'A completed print job cannot be refunded.')
        }

        const method = String(row.refund_method) as PrintingRefundMethod
        let gcashRef: string | null = null
        if (method === 'GCash') {
          gcashRef = await assertGcashRefundReferenceUnused(connection, body.gcashRefundReference ?? body.gcash_refund_reference)
          storedProof = await storeNormalizedProof(storage, proofFile)
        }

        const refundNumber = generateRefundNumber()
        await connection.execute(
          `UPDATE print_payment_refunds
           SET refund_status = 'Completed',
               refund_number = ?,
               reviewed_by_user_id = COALESCE(reviewed_by_user_id, ?),
               reviewed_at = COALESCE(reviewed_at, NOW()),
               completed_by_user_id = ?,
               completed_at = NOW(),
               completion_note = ?,
               gcash_refund_reference = ?,
               proof_storage_key = ?,
               proof_mime_type = ?,
               proof_byte_size = ?,
               proof_sha256 = ?,
               version = version + 1,
               updated_at = NOW()
           WHERE refund_id = ?`,
          [
            refundNumber,
            librarian.userId,
            librarian.userId,
            note,
            gcashRef,
            storedProof?.storageKey ?? null,
            storedProof?.mimeType ?? null,
            storedProof?.byteSize ?? null,
            storedProof?.sha256 ?? null,
            refundId,
          ],
        )

        await connection.execute(
          `UPDATE print_requests
           SET job_status = 'Cancelled', cancelled_at = NOW(), cancelled_reason = 'Refunded',
               payment_status = 'Refunded', updated_at = NOW(), row_version = row_version + 1
           WHERE request_id = ?`,
          [row.request_id],
        )
        await connection.execute(
          `INSERT INTO print_status_history (request_id, from_status, to_status, changed_by_user_id, reason)
           VALUES (?, ?, 'Cancelled', ?, 'Refunded')`,
          [row.request_id, row.job_status, librarian.userId],
        )
        await connection.execute(
          `INSERT INTO print_payment_refund_events (refund_id, actor_account_id, event_type, details)
           VALUES (?, ?, 'Completed', ?::jsonb)`,
          [refundId, librarian.accountId, JSON.stringify({ refundNumber, gcashRefundReference: gcashRef, note })],
        )

        await insertUserNotice(connection, {
          userId: Number(row.user_id),
          title: 'Printing refund completed',
          body: `Refund ${refundNumber}: PHP ${Number(row.refund_amount_php).toFixed(2)} returned via ${method}${gcashRef ? ` (Ref. ${gcashRef})` : ''} for ${String(row.file_name)}.`,
          triggerType: 'Printing Update',
          sourceType: 'Print Request',
          sourceId: Number(row.request_id),
          actionPath: rolePath(String(row.user_role), 'printing') ?? '/student/printing',
          priority: 'Important',
          dedupeKey: `print-refund:${refundId}:completed`,
        })

        const result = await loadMappedRefund(connection, refundId, true)
        await connection.commit()
        return result.mapped
      } catch (error) {
        await connection.rollback()
        if (storedProof) await storage.remove(storedProof.storageKey).catch(() => undefined)
        throw error
      } finally {
        connection.release()
      }
    },

    async readRefundForPdf(actor: PrintingRefundActor, refundIdValue: unknown, scope: 'borrower' | 'admin'): Promise<PrintingRefundPdfRecord> {
      const refundId = parseUuid(refundIdValue, 'PRINT_REFUND_INVALID', 'The printing refund ID is invalid.')
      let borrowerUserId: number | null = null
      if (scope === 'borrower') {
        borrowerUserId = (await resolveBorrowerActor(database, actor)).userId
      } else {
        await resolveLibrarianActor(database, actor)
      }
      const { raw } = await loadMappedRefund(database, refundId, false)
      if (scope === 'borrower' && Number(raw.user_id) !== borrowerUserId) {
        throw new HttpError(404, 'PRINT_REFUND_NOT_FOUND', 'The printing refund record was not found.')
      }
      if (String(raw.refund_status) !== 'Completed' || !raw.refund_number) {
        throw new HttpError(409, 'PRINT_REFUND_NOT_COMPLETED', 'Refund record PDF is available once the refund is completed.')
      }
      return {
        refundNumber: String(raw.refund_number),
        requestId: Number(raw.request_id),
        studentName: String(raw.student_name),
        schoolId: String(raw.school_id),
        fileName: String(raw.file_name),
        refundMethod: String(raw.refund_method) as PrintingRefundMethod,
        refundAmountPhp: Number(raw.refund_amount_php),
        reason: String(raw.reason),
        recipientGcashName: raw.recipient_gcash_name ? String(raw.recipient_gcash_name) : null,
        recipientGcashMobileMasked: maskPhMobile(raw.recipient_gcash_mobile ? String(raw.recipient_gcash_mobile) : null),
        gcashRefundReference: raw.gcash_refund_reference ? String(raw.gcash_refund_reference) : null,
        completedBy: String(raw.completed_by_name ?? 'Authorized Librarian'),
        completedAt: raw.completed_at,
        completionNote: raw.completion_note ? String(raw.completion_note) : null,
      }
    },

    async readRefundProofImage(actor: PrintingRefundActor, refundIdValue: unknown, scope: 'borrower' | 'admin'): Promise<Buffer> {
      const refundId = parseUuid(refundIdValue, 'PRINT_REFUND_INVALID', 'The printing refund ID is invalid.')
      let borrowerUserId: number | null = null
      if (scope === 'borrower') {
        borrowerUserId = (await resolveBorrowerActor(database, actor)).userId
      } else {
        await resolveLibrarianActor(database, actor)
      }
      const { raw } = await loadMappedRefund(database, refundId, false)
      if (scope === 'borrower' && Number(raw.user_id) !== borrowerUserId) {
        throw new HttpError(404, 'PRINT_REFUND_NOT_FOUND', 'The printing refund record was not found.')
      }
      if (!raw.proof_storage_key) {
        throw new HttpError(404, 'PAYMENT_PROOF_NOT_FOUND', 'No proof image is attached to this refund.')
      }
      return storage.read(String(raw.proof_storage_key))
    },
  }
}

export const printingRefundsService = createPrintingRefundsService()
