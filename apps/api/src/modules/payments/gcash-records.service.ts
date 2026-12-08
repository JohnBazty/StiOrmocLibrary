import { randomBytes, randomUUID } from 'node:crypto'
import { db, type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { requireLibraryActor } from '../../core/library-permissions.ts'
import { recomputeFineStatus, refreshClearance } from '../fines/fines.service.ts'
import { insertUserNotice } from '../notifications/user-notices.ts'
import { printingPaidSql } from '../printing/printing-paid.ts'
import { MAX_PAYMENT_PROOF_BYTES, normalizePaymentProof, paymentProofStorage, type ProofStorage } from '../printing/payment-proof.storage.ts'
import { serviceChargePaidSql } from '../service-charges/service-charges.service.ts'
import { gcashAvailability, type createGcashAvailability } from './gcash-availability.ts'
import { assertGcashReferenceUnused, checkGcashReferenceAvailability, parseGcashReference, parseOptionalMobile } from './gcash-reference.ts'
import { paymentId, positiveId } from './payments.validation.ts'

export type GcashPaymentKind = 'Printing' | 'Fine' | 'LostBook' | 'Other'
export type GcashActor = { accountId?: number; role?: string }

type Executor = Pick<Pool | PoolConnection, 'execute'>
type GcashAvailabilityService = ReturnType<typeof createGcashAvailability>
type SettlementDeps = {
  recomputeFineStatus: typeof recomputeFineStatus
  refreshClearance: typeof refreshClearance
}

const TARGET_COLUMN: Record<GcashPaymentKind, string> = {
  Printing: 'print_request_id',
  Fine: 'fine_id',
  LostBook: 'lost_book_report_id',
  Other: 'service_charge_id',
}

function parseKind(value: unknown): GcashPaymentKind {
  if (value === 'Printing' || value === 'Fine' || value === 'LostBook' || value === 'Other') return value
  throw new HttpError(422, 'GCASH_KIND_INVALID', 'Choose a valid charge type (Printing, Fine, LostBook, or Other).')
}

function parseOptionalNote(value: unknown, minLength: number, maxLength: number, required: boolean, label: string): string | null {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(422, 'GCASH_NOTE_INVALID', `Enter ${label} (${minLength}-${maxLength} characters).`)
    return null
  }
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) {
    if (required) throw new HttpError(422, 'GCASH_NOTE_INVALID', `Enter ${label} (${minLength}-${maxLength} characters).`)
    return null
  }
  if (text.length < minLength || text.length > maxLength || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
    throw new HttpError(422, 'GCASH_NOTE_INVALID', `Enter ${label} (${minLength}-${maxLength} characters).`)
  }
  return text
}

function toCentavos(value: unknown): bigint {
  const numeric = Number(value ?? 0)
  if (!Number.isFinite(numeric) || numeric <= 0) return 0n
  return BigInt(Math.round(numeric * 100))
}

function centavosToPhpString(centavos: bigint): string {
  const safe = centavos < 0n ? 0n : centavos
  return `${safe / 100n}.${String(safe % 100n).padStart(2, '0')}`
}

function manilaDateStamp(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(now)
    .replaceAll('-', '')
}

function submissionKind(row: RowDataPacket): GcashPaymentKind {
  if (row.print_request_id != null) return 'Printing'
  if (row.fine_id != null) return 'Fine'
  if (row.lost_book_report_id != null) return 'LostBook'
  return 'Other'
}

function submissionTargetId(row: RowDataPacket): number {
  if (row.print_request_id != null) return Number(row.print_request_id)
  if (row.fine_id != null) return Number(row.fine_id)
  if (row.lost_book_report_id != null) return Number(row.lost_book_report_id)
  return Number(row.service_charge_id)
}

function mapSubmission(row: RowDataPacket) {
  const kind = submissionKind(row)
  return {
    submissionId: String(row.submission_id),
    kind,
    targetId: submissionTargetId(row),
    userId: Number(row.user_id),
    accountId: Number(row.account_id),
    payerName: row.payer_name ? String(row.payer_name) : null,
    schoolId: row.school_id ? String(row.school_id) : null,
    description: row.description ? String(row.description) : `${kind} payment`,
    amountPhp: Number(row.amount_php),
    amountCentavos: Number(toCentavos(row.amount_php)),
    gcashReference: String(row.gcash_reference),
    senderMobile: row.sender_mobile ? String(row.sender_mobile) : null,
    reviewStatus: String(row.review_status),
    reviewedByUserId: row.reviewed_by_user_id != null ? Number(row.reviewed_by_user_id) : null,
    reviewedByName: row.reviewed_by_name ? String(row.reviewed_by_name) : null,
    reviewedAt: row.reviewed_at ?? null,
    reviewNote: row.review_note ? String(row.review_note) : null,
    version: Number(row.version),
    receiptId: row.receipt_id != null ? Number(row.receipt_id) : null,
    receiptNumber: row.receipt_number ? String(row.receipt_number) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const SUBMISSION_SELECT = `
  SELECT s.*,
    u.full_name AS payer_name,
    u.school_id AS school_id,
    rev.full_name AS reviewed_by_name,
    CASE
      WHEN s.print_request_id IS NOT NULL THEN COALESCE((SELECT pr.file_name FROM print_requests pr WHERE pr.request_id = s.print_request_id), 'Printing bill')
      WHEN s.fine_id IS NOT NULL THEN 'Library fine'
      WHEN s.lost_book_report_id IS NOT NULL THEN 'Lost-book replacement charge'
      ELSE COALESCE((SELECT sc.description FROM library_service_charges sc WHERE sc.charge_id = s.service_charge_id), 'Library service charge')
    END AS description,
    COALESCE(
      (SELECT prr.print_receipt_id FROM print_payment_receipts prr WHERE prr.gcash_submission_id = s.submission_id LIMIT 1),
      (SELECT fpr.fine_payment_receipt_id FROM fine_payment_receipts fpr WHERE fpr.gcash_submission_id = s.submission_id LIMIT 1),
      (SELECT scp.service_payment_id FROM library_service_cash_payments scp WHERE scp.gcash_submission_id = s.submission_id LIMIT 1)
    ) AS receipt_id,
    COALESCE(
      (SELECT prr.receipt_number FROM print_payment_receipts prr WHERE prr.gcash_submission_id = s.submission_id LIMIT 1),
      (SELECT fpr.receipt_number FROM fine_payment_receipts fpr WHERE fpr.gcash_submission_id = s.submission_id LIMIT 1),
      (SELECT scp.receipt_number FROM library_service_cash_payments scp WHERE scp.gcash_submission_id = s.submission_id LIMIT 1)
    ) AS receipt_number
  FROM gcash_payment_submissions s
  JOIN users u ON u.user_id = s.user_id
  LEFT JOIN users rev ON rev.user_id = s.reviewed_by_user_id`

type BillSnapshot = {
  kind: GcashPaymentKind
  targetId: number
  description: string
  assessedCentavos: bigint
  paidCentavos: bigint
  adjustedCentavos: bigint
  remainingCentavos: bigint
  payable: boolean
  blockedReason: string | null
  raw: RowDataPacket
}

async function loadBill(
  q: Executor,
  kind: GcashPaymentKind,
  targetId: number,
  userId: number,
  forUpdate: boolean,
): Promise<BillSnapshot | null> {
  const lock = forUpdate ? ' FOR UPDATE' : ''
  const lockOf = (alias: string) => (forUpdate ? ` FOR UPDATE OF ${alias}` : '')

  if (kind === 'Printing') {
    if (forUpdate) {
      const [exists] = await q.execute<RowDataPacket[]>('SELECT request_id FROM print_requests WHERE request_id = ? AND user_id = ? FOR UPDATE', [targetId, userId])
      if (!exists[0]) return null
    }
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT pr.*, u.full_name, u.school_id, (${printingPaidSql()}) AS paid_amount
       FROM print_requests pr JOIN users u ON u.user_id = pr.user_id
       WHERE pr.request_id = ? AND pr.user_id = ?${lockOf('pr')}`,
      [targetId, userId],
    )
    const row = rows[0]
    if (!row) return null
    const assessed = toCentavos(row.calculated_cost)
    const paid = toCentavos(row.paid_amount)
    const remaining = assessed > paid ? assessed - paid : 0n
    let blockedReason: string | null = null
    if (row.job_status === 'Cancelled') blockedReason = 'This printing request was cancelled.'
    else if (row.pricing_review_state !== 'Ready') blockedReason = 'Staff are still finalizing the printing cost for this request.'
    else if (remaining <= 0n || row.payment_status === 'Paid') blockedReason = 'This printing bill is already paid.'
    return {
      kind,
      targetId,
      description: String(row.file_name || 'Printing request'),
      assessedCentavos: assessed,
      paidCentavos: paid,
      adjustedCentavos: 0n,
      remainingCentavos: remaining,
      payable: blockedReason === null,
      blockedReason,
      raw: row,
    }
  }

  if (kind === 'Fine') {
    if (forUpdate) {
      const [exists] = await q.execute<RowDataPacket[]>('SELECT fine_id FROM fines WHERE fine_id = ? AND user_id = ? FOR UPDATE', [targetId, userId])
      if (!exists[0]) return null
    }
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT f.*,
         COALESCE((SELECT SUM(a.amount_allocated) FROM fine_payment_allocations a
           JOIN fine_payment_receipts r ON r.fine_payment_receipt_id = a.fine_payment_receipt_id
           WHERE a.fine_id = f.fine_id AND r.receipt_status = 'Issued'), 0) AS paid_amount,
         COALESCE((SELECT SUM(amount_adjusted) FROM fine_adjustments WHERE fine_id = f.fine_id), 0) AS adjusted_amount,
         COALESCE(f.fine_type = 'Overdue' AND bt.transaction_status IN ('Borrowed', 'Overdue') AND bt.lost_confirmed_at IS NULL, false) AS accruing
       FROM fines f
       LEFT JOIN borrow_transactions bt ON bt.transaction_id = f.transaction_id
       WHERE f.fine_id = ? AND f.user_id = ?${lockOf('f')}`,
      [targetId, userId],
    )
    const row = rows[0]
    if (!row) return null
    const assessed = toCentavos(row.fine_amount)
    const paid = toCentavos(row.paid_amount)
    const adjusted = toCentavos(row.adjusted_amount)
    const deducted = paid + adjusted
    const remaining = assessed > deducted ? assessed - deducted : 0n
    let blockedReason: string | null = null
    if (row.accruing === true || row.payment_status === 'Accruing') {
      blockedReason = 'Return the overdue book first before paying this fine.'
    } else if (row.payment_status === 'Waived' || row.payment_status === 'Voided') {
      blockedReason = 'This fine is waived and does not require payment.'
    } else if (remaining <= 0n || row.payment_status === 'Paid') {
      blockedReason = 'This fine is already paid.'
    }
    return {
      kind,
      targetId,
      description: `${String(row.fine_type || 'Library')} fine`,
      assessedCentavos: assessed,
      paidCentavos: paid,
      adjustedCentavos: adjusted,
      remainingCentavos: remaining,
      payable: blockedReason === null,
      blockedReason,
      raw: row,
    }
  }

  if (kind === 'LostBook') {
    if (forUpdate) {
      const [exists] = await q.execute<RowDataPacket[]>('SELECT lost_book_report_id FROM lost_book_reports WHERE lost_book_report_id = ? AND user_id = ? FOR UPDATE', [targetId, userId])
      if (!exists[0]) return null
    }
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT l.*,
         COALESCE((SELECT SUM(a.amount_allocated) FROM fine_payment_allocations a
           JOIN fine_payment_receipts r ON r.fine_payment_receipt_id = a.fine_payment_receipt_id
           WHERE a.lost_book_report_id = l.lost_book_report_id AND r.receipt_status = 'Issued'), 0) AS paid_amount
       FROM lost_book_reports l
       WHERE l.lost_book_report_id = ? AND l.user_id = ?${lock}`,
      [targetId, userId],
    )
    const row = rows[0]
    if (!row) return null
    const assessed = toCentavos(row.replacement_charge)
    const paid = toCentavos(row.paid_amount)
    const remaining = assessed > paid ? assessed - paid : 0n
    let blockedReason: string | null = null
    if (row.report_status !== 'Confirmed') blockedReason = 'This lost-book report is not yet confirmed for payment.'
    else if (row.payment_status === 'Waived') blockedReason = 'This replacement charge is waived.'
    else if (remaining <= 0n || row.payment_status === 'Paid') blockedReason = 'This replacement charge is already paid.'
    return {
      kind,
      targetId,
      description: 'Lost-book replacement charge',
      assessedCentavos: assessed,
      paidCentavos: paid,
      adjustedCentavos: 0n,
      remainingCentavos: remaining,
      payable: blockedReason === null,
      blockedReason,
      raw: row,
    }
  }

  // Other (library_service_charges)
  if (forUpdate) {
    const [exists] = await q.execute<RowDataPacket[]>('SELECT charge_id FROM library_service_charges WHERE charge_id = ? AND user_id = ? FOR UPDATE', [targetId, userId])
    if (!exists[0]) return null
  }
  const [rows] = await q.execute<RowDataPacket[]>(
    `SELECT c.*, u.full_name, u.school_id, (${serviceChargePaidSql()}) AS paid_amount
     FROM library_service_charges c JOIN users u ON u.user_id = c.user_id
     WHERE c.charge_id = ? AND c.user_id = ?${lockOf('c')}`,
    [targetId, userId],
  )
  const row = rows[0]
  if (!row) return null
  const assessed = toCentavos(row.amount_assessed)
  const paid = toCentavos(row.paid_amount)
  const remaining = assessed > paid ? assessed - paid : 0n
  let blockedReason: string | null = null
  if (row.charge_status !== 'Active') blockedReason = 'This service charge is cancelled.'
  else if (remaining <= 0n) blockedReason = 'This service charge is already paid.'
  return {
    kind,
    targetId,
    description: String(row.description || 'Library service charge'),
    assessedCentavos: assessed,
    paidCentavos: paid,
    adjustedCentavos: 0n,
    remainingCentavos: remaining,
    payable: blockedReason === null,
    blockedReason,
    raw: row,
  }
}

export function createGcashRecordsService(
  pool: Pool = db,
  availability: GcashAvailabilityService = gcashAvailability,
  storage: ProofStorage = paymentProofStorage,
  deps: SettlementDeps = { recomputeFineStatus, refreshClearance },
) {
  async function transaction<T>(run: (q: PoolConnection) => Promise<T>): Promise<T> {
    const q = await pool.getConnection()
    try {
      await q.beginTransaction()
      const result = await run(q)
      await q.commit()
      return result
    } catch (error) {
      await q.rollback()
      throw error
    } finally {
      q.release()
    }
  }

  async function requireBorrower(q: Executor, actor: GcashActor) {
    if (!['Student', 'Faculty'].includes(String(actor.role))) {
      throw new HttpError(403, 'PAYMENT_ROLE_FORBIDDEN', 'Use a student or faculty account for this payment.')
    }
    const accountId = positiveId(actor.accountId)
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT a.account_id, a.user_id, a.role, u.full_name, u.school_id
       FROM accounts a JOIN users u ON u.user_id = a.user_id
       WHERE a.account_id = ? AND a.role = ? AND a.account_status = 'Active' AND u.account_status = 'Active'`,
      [accountId, actor.role],
    )
    if (!rows[0]) throw new HttpError(401, 'PAYMENT_OWNER_UNAVAILABLE', 'Sign in again.')
    return {
      accountId: Number(rows[0].account_id),
      userId: Number(rows[0].user_id),
      role: String(rows[0].role),
      fullName: String(rows[0].full_name),
      schoolId: String(rows[0].school_id),
    }
  }

  async function requireDeskActor(q: Executor, actor: GcashActor) {
    const accountId = positiveId(actor.accountId)
    await requireLibraryActor(q, accountId, 'desk.operate')
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT a.account_id, a.user_id, a.role, u.full_name
       FROM accounts a JOIN users u ON u.user_id = a.user_id
       WHERE a.account_id = ? AND a.account_status = 'Active' AND u.account_status = 'Active'`,
      [accountId],
    )
    if (!rows[0]) throw new HttpError(401, 'JWT_REQUIRED', 'Sign in again.')
    return {
      accountId: Number(rows[0].account_id),
      userId: Number(rows[0].user_id),
      role: String(rows[0].role),
      fullName: String(rows[0].full_name),
    }
  }

  async function notifyReviewers(q: PoolConnection, kind: GcashPaymentKind, submissionId: string, payerName: string, amountPhp: string) {
    const roleFilter = kind === 'Printing' ? "a.role IN ('Librarian', 'Staff')" : "a.role = 'Librarian'"
    const [reviewers] = await q.execute<RowDataPacket[]>(
      `SELECT DISTINCT a.user_id, a.role FROM accounts a
       JOIN users u ON u.user_id = a.user_id
       WHERE ${roleFilter} AND a.account_status = 'Active' AND u.account_status = 'Active'`,
    )
    for (const reviewer of reviewers) {
      const actionPath = reviewer.role === 'Staff' ? '/staff/payments' : '/librarian/payments'
      await insertUserNotice(q, {
        userId: Number(reviewer.user_id),
        title: `GCash payment awaiting verification (${kind})`,
        body: `${payerName} submitted a ₱${amountPhp} GCash receipt for review.`,
        triggerType: 'gcash_payment_submitted',
        sourceType: 'gcash_submission',
        sourceId: 0,
        actionPath,
        priority: 'Normal',
        dedupeKey: `gcash-sub:${submissionId}:${reviewer.user_id}`,
      })
    }
  }

  async function notifyBorrower(
    q: PoolConnection,
    userId: number,
    submissionId: string,
    title: string,
    body: string,
    triggerType: string,
  ) {
    await insertUserNotice(q, {
      userId,
      title,
      body,
      triggerType,
      sourceType: 'gcash_submission',
      sourceId: 0,
      actionPath: `/payments/result?submission=${submissionId}`,
      priority: 'Important',
      dedupeKey: `${triggerType}:${submissionId}`,
    })
  }

  return {
    async options(actor: GcashActor, query: Record<string, unknown>) {
      const kind = parseKind(query.kind)
      const targetId = positiveId(query.targetId)
      const borrower = await requireBorrower(pool, actor)
      const bill = await loadBill(pool, kind, targetId, borrower.userId, false)
      if (!bill) throw new HttpError(404, 'PAYMENT_BILL_NOT_FOUND', 'The selected charge was not found.')

      const receiver = await availability.getReceiverConfig()
      const [subRows] = await pool.execute<RowDataPacket[]>(
        `${SUBMISSION_SELECT}
         WHERE s.user_id = ? AND s.${TARGET_COLUMN[kind]} = ?
         ORDER BY s.created_at DESC LIMIT 1`,
        [borrower.userId, targetId],
      )
      const latestSubmission = subRows[0] ? mapSubmission(subRows[0]) : null

      let paymentAllowed = bill.payable
      let blockedReason = bill.blockedReason
      if (paymentAllowed && !receiver.enabled) {
        paymentAllowed = false
        blockedReason = 'GCash payments are temporarily unavailable. You can pay at the library counter.'
      }
      if (paymentAllowed && latestSubmission && latestSubmission.reviewStatus === 'Pending') {
        paymentAllowed = false
        blockedReason = 'You already have a GCash payment awaiting staff verification for this charge.'
      }

      return {
        kind,
        targetId,
        description: bill.description,
        assessedCentavos: Number(bill.assessedCentavos),
        paidCentavos: Number(bill.paidCentavos),
        remainingCentavos: Number(bill.remainingCentavos),
        feeCentavos: 0,
        paymentAllowed,
        blockedReason,
        activeSubmission: latestSubmission,
        receiver,
      }
    },

    async checkReference(rawReference: unknown) {
      const reference = parseGcashReference(rawReference)
      const result = await checkGcashReferenceAvailability(pool, reference)
      return { valid: true, ...result }
    },

    async submit(actor: GcashActor, body: Record<string, unknown>, file?: Express.Multer.File) {
      const kind = parseKind(body.kind)
      const targetId = positiveId(body.targetId ?? body.target_id)
      const gcashReference = parseGcashReference(body.gcashReference ?? body.gcash_reference)
      const senderMobile = parseOptionalMobile(body.senderMobile ?? body.sender_mobile)
      const requestKey = paymentId(body.requestKey ?? body.request_key)

      const image = await normalizePaymentProof(file)
      if (image.contents.length > MAX_PAYMENT_PROOF_BYTES) {
        throw new HttpError(422, 'PAYMENT_PROOF_TOO_LARGE', 'Use a smaller receipt image (maximum 3 MB).')
      }

      const storageKey = `payment-proofs/${randomUUID()}.png`
      let stored = false

      try {
        return await transaction(async q => {
          const borrower = await requireBorrower(q, actor)

          const [settings] = await q.execute<RowDataPacket[]>('SELECT enabled FROM gcash_payment_settings WHERE singleton = TRUE')
          if (!settings[0] || settings[0].enabled !== true) {
            throw new HttpError(409, 'GCASH_UNAVAILABLE', 'GCash payments are temporarily unavailable. Please pay at the library counter.')
          }

          // Idempotent retry on (user_id, request_key)
          const [existingRetry] = await q.execute<RowDataPacket[]>(
            `${SUBMISSION_SELECT} WHERE s.user_id = ? AND s.request_key = ?`,
            [borrower.userId, requestKey],
          )
          if (existingRetry[0]) {
            const existing = mapSubmission(existingRetry[0])
            if (existing.kind !== kind || existing.targetId !== targetId || existing.gcashReference !== gcashReference) {
              throw new HttpError(409, 'GCASH_RETRY_MISMATCH', 'This payment request was already submitted with different details.')
            }
            return existing
          }

          const bill = await loadBill(q, kind, targetId, borrower.userId, true)
          if (!bill) throw new HttpError(404, 'PAYMENT_BILL_NOT_FOUND', 'The selected charge was not found.')
          if (!bill.payable || bill.remainingCentavos <= 0n) {
            throw new HttpError(409, 'PAYMENT_BILL_NOT_PAYABLE', bill.blockedReason || 'This charge cannot be paid right now.')
          }

          const [pendingBill] = await q.execute<RowDataPacket[]>(
            `SELECT submission_id FROM gcash_payment_submissions
             WHERE ${TARGET_COLUMN[kind]} = ? AND review_status = 'Pending' LIMIT 1`,
            [targetId],
          )
          if (pendingBill[0]) {
            throw new HttpError(409, 'GCASH_SUBMISSION_PENDING', 'A GCash payment is already awaiting staff verification for this charge.')
          }

          await assertGcashReferenceUnused(q, gcashReference)

          const amountPhp = centavosToPhpString(bill.remainingCentavos)
          await storage.put(storageKey, image.contents)
          stored = true

          const [inserted] = await q.execute<ResultSetHeader>(
            `INSERT INTO gcash_payment_submissions (
               account_id, user_id, ${TARGET_COLUMN[kind]}, amount_php, gcash_reference, sender_mobile,
               receipt_storage_key, mime_type, byte_size, sha256, request_key
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             RETURNING submission_id`,
            [
              borrower.accountId,
              borrower.userId,
              targetId,
              amountPhp,
              gcashReference,
              senderMobile,
              storageKey,
              image.mimeType,
              image.contents.length,
              image.sha256,
              requestKey,
            ],
          )
          const insertedId = String(inserted.rows[0].submission_id)

          await q.execute(
            `INSERT INTO gcash_payment_events (submission_id, actor_account_id, event_type, details)
             VALUES (?, ?, 'Submitted', ?::jsonb)`,
            [insertedId, borrower.accountId, JSON.stringify({ kind, targetId, amountPhp, gcashReference })],
          )

          await notifyReviewers(q, kind, insertedId, borrower.fullName, amountPhp)

          const [rows] = await q.execute<RowDataPacket[]>(`${SUBMISSION_SELECT} WHERE s.submission_id = ?`, [insertedId])
          return mapSubmission(rows[0])
        })
      } catch (error) {
        if (stored) {
          await storage.remove(storageKey).catch(() => {})
        }
        throw error
      }
    },

    async readSubmission(actor: GcashActor, rawId: unknown) {
      const id = paymentId(rawId)
      const borrower = await requireBorrower(pool, actor)
      const [rows] = await pool.execute<RowDataPacket[]>(
        `${SUBMISSION_SELECT} WHERE s.submission_id = ? AND s.user_id = ?`,
        [id, borrower.userId],
      )
      if (!rows[0]) throw new HttpError(404, 'GCASH_SUBMISSION_NOT_FOUND', 'The GCash payment submission was not found.')
      return mapSubmission(rows[0])
    },

    async readReceiptImage(actor: GcashActor, rawId: unknown, scope: 'borrower' | 'staff') {
      const id = paymentId(rawId)
      if (scope === 'borrower') {
        const borrower = await requireBorrower(pool, actor)
        const [rows] = await pool.execute<RowDataPacket[]>(
          'SELECT receipt_storage_key FROM gcash_payment_submissions WHERE submission_id = ? AND user_id = ?',
          [id, borrower.userId],
        )
        if (!rows[0]) throw new HttpError(404, 'GCASH_SUBMISSION_NOT_FOUND', 'The receipt image was not found.')
        return storage.read(String(rows[0].receipt_storage_key))
      }

      const desk = await requireDeskActor(pool, actor)
      const [rows] = await pool.execute<RowDataPacket[]>(
        'SELECT receipt_storage_key, print_request_id FROM gcash_payment_submissions WHERE submission_id = ?',
        [id],
      )
      if (!rows[0]) throw new HttpError(404, 'GCASH_SUBMISSION_NOT_FOUND', 'The receipt image was not found.')
      if (desk.role === 'Staff' && rows[0].print_request_id == null) {
        throw new HttpError(403, 'STAFF_PRINTING_PAYMENTS_ONLY', 'Staff may view only printing payments.')
      }
      return storage.read(String(rows[0].receipt_storage_key))
    },

    async cancelSubmission(actor: GcashActor, rawId: unknown) {
      const id = paymentId(rawId)
      return transaction(async q => {
        const borrower = await requireBorrower(q, actor)
        const [rows] = await q.execute<RowDataPacket[]>(
          'SELECT * FROM gcash_payment_submissions WHERE submission_id = ? AND user_id = ? FOR UPDATE',
          [id, borrower.userId],
        )
        if (!rows[0]) throw new HttpError(404, 'GCASH_SUBMISSION_NOT_FOUND', 'The GCash payment submission was not found.')
        if (rows[0].review_status !== 'Pending') {
          throw new HttpError(409, 'GCASH_SUBMISSION_NOT_PENDING', 'Only pending GCash submissions can be cancelled.')
        }
        await q.execute(
          `UPDATE gcash_payment_submissions
           SET review_status = 'Cancelled', version = version + 1, updated_at = NOW()
           WHERE submission_id = ?`,
          [id],
        )
        await q.execute(
          `INSERT INTO gcash_payment_events (submission_id, actor_account_id, event_type, details)
           VALUES (?, ?, 'Cancelled', '{}'::jsonb)`,
          [id, borrower.accountId],
        )
        const [updated] = await q.execute<RowDataPacket[]>(`${SUBMISSION_SELECT} WHERE s.submission_id = ?`, [id])
        return mapSubmission(updated[0])
      })
    },

    async listAdminQueue(actor: GcashActor, query: Record<string, unknown>) {
      const desk = await requireDeskActor(pool, actor)
      const requestedKind = typeof query.kind === 'string' && query.kind.trim() ? parseKind(query.kind.trim()) : null
      if (desk.role === 'Staff' && requestedKind && requestedKind !== 'Printing') {
        throw new HttpError(403, 'STAFF_PRINTING_PAYMENTS_ONLY', 'Staff may view only printing payments.')
      }
      const effectiveKind = desk.role === 'Staff' ? 'Printing' : requestedKind

      const statusRaw = typeof query.status === 'string' ? query.status.trim() : ''
      if (statusRaw && !['Pending', 'Verified', 'Rejected', 'Cancelled'].includes(statusRaw)) {
        throw new HttpError(422, 'GCASH_FILTER_INVALID', 'Choose a valid review status.')
      }
      const search = typeof query.search === 'string' ? query.search.trim() : ''
      if (search.length > 120) {
        throw new HttpError(422, 'GCASH_FILTER_INVALID', 'Search text is too long.')
      }
      const page = query.page === undefined || query.page === '' ? 1 : positiveId(query.page)
      const limit = query.limit === undefined || query.limit === '' ? 25 : Math.min(50, positiveId(query.limit))

      const clauses: string[] = []
      const values: unknown[] = []
      if (effectiveKind) clauses.push(`s.${TARGET_COLUMN[effectiveKind]} IS NOT NULL`)
      if (statusRaw) {
        clauses.push('s.review_status = ?')
        values.push(statusRaw)
      }
      if (search) {
        clauses.push(`(position(lower(?) IN lower(s.gcash_reference || ' ' || u.full_name || ' ' || u.school_id)) > 0)`)
        values.push(search)
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''

      const [counts] = await pool.execute<RowDataPacket[]>(
        `SELECT COUNT(*)::int AS total
         FROM gcash_payment_submissions s JOIN users u ON u.user_id = s.user_id ${where}`,
        values,
      )
      const [rows] = await pool.execute<RowDataPacket[]>(
        `${SUBMISSION_SELECT} ${where}
         ORDER BY CASE WHEN s.review_status = 'Pending' THEN 0 ELSE 1 END, s.created_at DESC
         LIMIT ? OFFSET ?`,
        [...values, limit, (page - 1) * limit],
      )

      return {
        items: rows.map(mapSubmission),
        pagination: { page, limit, total: Number(counts[0]?.total ?? 0) },
      }
    },

    async verifySubmission(actor: GcashActor, rawId: unknown, body: Record<string, unknown> = {}) {
      const id = paymentId(rawId)
      const note = parseOptionalNote(body.note ?? body.reviewNote, 1, 1000, false, 'verification note')

      return transaction(async q => {
        const desk = await requireDeskActor(q, actor)
        const [subRows] = await q.execute<RowDataPacket[]>(
          'SELECT * FROM gcash_payment_submissions WHERE submission_id = ? FOR UPDATE',
          [id],
        )
        const sub = subRows[0]
        if (!sub) throw new HttpError(404, 'GCASH_SUBMISSION_NOT_FOUND', 'The GCash payment submission was not found.')

        const kind = submissionKind(sub)
        if (desk.role === 'Staff' && kind !== 'Printing') {
          throw new HttpError(403, 'STAFF_PRINTING_PAYMENTS_ONLY', 'Staff may verify only printing payments.')
        }
        if (sub.review_status !== 'Pending') {
          throw new HttpError(409, 'GCASH_SUBMISSION_ALREADY_REVIEWED', 'This GCash payment submission has already been reviewed.')
        }

        const gcashReference = String(sub.gcash_reference)
        await assertGcashReferenceUnused(q, gcashReference, id)

        const targetId = submissionTargetId(sub)
        const userId = Number(sub.user_id)
        const bill = await loadBill(q, kind, targetId, userId, true)
        if (!bill || !bill.payable) {
          throw new HttpError(409, 'PAYMENT_BILL_NOT_PAYABLE', bill?.blockedReason || 'This charge is no longer payable.')
        }

        const submittedCentavos = toCentavos(sub.amount_php)
        if (submittedCentavos !== bill.remainingCentavos) {
          throw new HttpError(
            409,
            'GCASH_BALANCE_CHANGED',
            'The remaining balance changed since this GCash receipt was submitted. Reject this submission so the payer can review the updated balance.',
          )
        }

        const now = new Date()
        const dateStamp = manilaDateStamp(now)
        const amountPhp = centavosToPhpString(submittedCentavos)
        const balanceBefore = centavosToPhpString(bill.remainingCentavos)
        const balanceAfter = '0.00'
        let receiptNumber = ''

        if (kind === 'Printing') {
          const row = bill.raw
          receiptNumber = `PG-${dateStamp}-${randomBytes(4).toString('hex').toUpperCase()}`
          const verificationCode = randomBytes(6).toString('hex').toUpperCase()
          await q.execute(
            `INSERT INTO print_payment_receipts (
               print_cash_payment_id, request_id, user_id, receipt_number, verification_code,
               student_name_snapshot, school_id_snapshot, file_name_snapshot,
               page_count_snapshot, copies_snapshot, total_sheets_snapshot,
               print_type_snapshot, paper_size_snapshot, amount_received, payment_method,
               received_by_user_id, received_by_name_snapshot, received_at,
               balance_before, balance_after, confirmation_source, transaction_fee_centavos,
               gcash_reference, gcash_submission_id
             ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'GCash', ?, ?, ?, ?, ?, 'Staff', 0, ?, ?)`,
            [
              targetId,
              userId,
              receiptNumber,
              verificationCode,
              row.full_name,
              row.school_id,
              row.file_name,
              row.page_count,
              row.number_of_copies,
              row.total_sheets,
              row.print_type,
              row.paper_size,
              amountPhp,
              desk.userId,
              desk.fullName,
              now,
              balanceBefore,
              balanceAfter,
              gcashReference,
              id,
            ],
          )
          await q.execute(
            `UPDATE print_requests SET payment_status = 'Paid', paid_at = ?, updated_at = NOW(), row_version = row_version + 1
             WHERE request_id = ?`,
            [now, targetId],
          )
        } else if (kind === 'Fine' || kind === 'LostBook') {
          const [insert] = await q.execute<ResultSetHeader>(
            `INSERT INTO fine_payment_receipts (
               request_key, user_id, amount_received, payment_method, received_by_user_id, received_at,
               confirmation_source, transaction_fee_centavos, gcash_reference, gcash_submission_id
             ) VALUES (?, ?, ?, 'GCash', ?, ?, 'Staff', 0, ?, ?)
             RETURNING fine_payment_receipt_id`,
            [`gcash:${id}`, userId, amountPhp, desk.userId, now, gcashReference, id],
          )
          const receiptId = Number(insert.rows[0].fine_payment_receipt_id)
          receiptNumber = `FG-${dateStamp}-${String(receiptId).padStart(6, '0')}`
          await q.execute('UPDATE fine_payment_receipts SET receipt_number = ? WHERE fine_payment_receipt_id = ?', [receiptNumber, receiptId])
          await q.execute(
            `INSERT INTO fine_payment_allocations (fine_payment_receipt_id, fine_id, lost_book_report_id, amount_allocated, balance_before, balance_after)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [receiptId, kind === 'Fine' ? targetId : null, kind === 'LostBook' ? targetId : null, amountPhp, balanceBefore, balanceAfter],
          )
          if (kind === 'Fine') {
            await deps.recomputeFineStatus(q, targetId)
          } else {
            await q.execute(
              `UPDATE lost_book_reports
               SET payment_status = 'Paid', paid_at = ?, payment_recorded_by_user_id = ?, updated_at = NOW()
               WHERE lost_book_report_id = ?`,
              [now, desk.userId, targetId],
            )
          }
          await deps.refreshClearance(q, userId)
        } else {
          // Other: library_service_charges
          const row = bill.raw
          receiptNumber = `SG-${dateStamp}-${randomBytes(4).toString('hex').toUpperCase()}`
          const verificationCode = randomBytes(6).toString('hex').toUpperCase()
          await q.execute(
            `INSERT INTO library_service_cash_payments (
               charge_id, amount_paid, request_key, received_by_user_id, received_at,
               receipt_number, verification_code, student_name_snapshot, school_id_snapshot,
               description_snapshot, received_by_name_snapshot, balance_before, balance_after,
               payment_method, gcash_reference, gcash_submission_id
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'GCash', ?, ?)`,
            [
              targetId,
              amountPhp,
              id,
              desk.userId,
              now,
              receiptNumber,
              verificationCode,
              row.full_name,
              row.school_id,
              row.description,
              desk.fullName,
              balanceBefore,
              balanceAfter,
              gcashReference,
              id,
            ],
          )
        }

        await q.execute(
          `UPDATE gcash_payment_submissions
           SET review_status = 'Verified', reviewed_by_user_id = ?, reviewed_at = ?, review_note = ?, version = version + 1, updated_at = NOW()
           WHERE submission_id = ?`,
          [desk.userId, now, note, id],
        )
        await q.execute(
          `INSERT INTO gcash_payment_events (submission_id, actor_account_id, event_type, details)
           VALUES (?, ?, 'Verified', ?::jsonb)`,
          [id, desk.accountId, JSON.stringify({ receiptNumber, gcashReference, amountPhp, note })],
        )
        await notifyBorrower(
          q,
          userId,
          id,
          'GCash payment verified',
          `Your ₱${amountPhp} GCash payment (Ref. ${gcashReference}) was verified. Payment record #${receiptNumber} is now available.`,
          'gcash_payment_verified',
        )

        const [updated] = await q.execute<RowDataPacket[]>(`${SUBMISSION_SELECT} WHERE s.submission_id = ?`, [id])
        return mapSubmission(updated[0])
      })
    },

    async rejectSubmission(actor: GcashActor, rawId: unknown, body: Record<string, unknown> = {}) {
      const id = paymentId(rawId)
      const reason = parseOptionalNote(body.reason ?? body.reviewNote, 10, 1000, true, 'a rejection reason')!

      return transaction(async q => {
        const desk = await requireDeskActor(q, actor)
        const [subRows] = await q.execute<RowDataPacket[]>(
          'SELECT * FROM gcash_payment_submissions WHERE submission_id = ? FOR UPDATE',
          [id],
        )
        const sub = subRows[0]
        if (!sub) throw new HttpError(404, 'GCASH_SUBMISSION_NOT_FOUND', 'The GCash payment submission was not found.')

        const kind = submissionKind(sub)
        if (desk.role === 'Staff' && kind !== 'Printing') {
          throw new HttpError(403, 'STAFF_PRINTING_PAYMENTS_ONLY', 'Staff may review only printing payments.')
        }
        if (sub.review_status !== 'Pending') {
          throw new HttpError(409, 'GCASH_SUBMISSION_ALREADY_REVIEWED', 'This GCash payment submission has already been reviewed.')
        }

        const now = new Date()
        await q.execute(
          `UPDATE gcash_payment_submissions
           SET review_status = 'Rejected', reviewed_by_user_id = ?, reviewed_at = ?, review_note = ?, version = version + 1, updated_at = NOW()
           WHERE submission_id = ?`,
          [desk.userId, now, reason, id],
        )
        await q.execute(
          `INSERT INTO gcash_payment_events (submission_id, actor_account_id, event_type, details)
           VALUES (?, ?, 'Rejected', ?::jsonb)`,
          [id, desk.accountId, JSON.stringify({ reason })],
        )
        await notifyBorrower(
          q,
          Number(sub.user_id),
          id,
          'GCash payment returned for correction',
          `Your GCash submission (Ref. ${String(sub.gcash_reference)}) needs attention: ${reason}`,
          'gcash_payment_rejected',
        )

        const [updated] = await q.execute<RowDataPacket[]>(`${SUBMISSION_SELECT} WHERE s.submission_id = ?`, [id])
        return mapSubmission(updated[0])
      })
    },
  }
}

export const gcashRecordsService = createGcashRecordsService()
