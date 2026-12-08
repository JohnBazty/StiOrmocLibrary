import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { db, type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { requireLibraryActor } from '../../core/library-permissions.ts'
import { recomputeFineStatus, refreshClearance } from '../fines/fines.service.ts'
import { insertUserNotice } from '../notifications/user-notices.ts'
import { printingPaidSql } from '../printing/printing-paid.ts'
import { paymentProofStorage, type ProofStorage } from '../printing/payment-proof.storage.ts'
import { serviceChargePaidSql } from '../service-charges/service-charges.service.ts'
import { gcashAvailability, type createGcashAvailability } from './gcash-availability.ts'
import { checkGcashReferenceAvailability, lockGcashReference } from './gcash-reference.ts'
import type { GcashActor, GcashPaymentKind } from './gcash-records.service.ts'
import { generateMockGcashReceiptPng, maskPhMobile } from './mock-gcash-receipt.image.ts'
import { paymentId, positiveId } from './payments.validation.ts'
import { receiptDeliveryService, type createReceiptDeliveryService } from './receipt-delivery.service.ts'

type Executor = Pick<Pool | PoolConnection, 'execute'>
type GcashAvailabilityService = ReturnType<typeof createGcashAvailability>
type ReceiptDeliveryService = ReturnType<typeof createReceiptDeliveryService>
type SettlementDeps = {
  recomputeFineStatus: typeof recomputeFineStatus
  refreshClearance: typeof refreshClearance
}

export type MockGcashDemoAccount = {
  label: string
  mobileNumber: string
  pin: string
}

export const MOCK_GCASH_DEMO_ACCOUNTS: readonly MockGcashDemoAccount[] = [
  { label: 'Practice Wallet 01', mobileNumber: '09170000001', pin: '1234' },
  { label: 'Practice Wallet 02', mobileNumber: '09170000002', pin: '1234' },
  { label: 'Practice Wallet 03', mobileNumber: '09170000003', pin: '1234' },
  { label: 'Practice Wallet 04', mobileNumber: '09170000004', pin: '1234' },
  { label: 'Practice Wallet 05', mobileNumber: '09170000005', pin: '1234' },
  { label: 'Practice Wallet 06', mobileNumber: '09170000006', pin: '1234' },
  { label: 'Practice Wallet 07', mobileNumber: '09170000007', pin: '1234' },
  { label: 'Practice Wallet 08', mobileNumber: '09170000008', pin: '1234' },
  { label: 'Practice Wallet 09', mobileNumber: '09170000009', pin: '1234' },
  { label: 'Practice Wallet 10', mobileNumber: '09170000010', pin: '1234' },
]

const TARGET_COLUMN: Record<GcashPaymentKind, string> = {
  Printing: 'print_request_id',
  Fine: 'fine_id',
  LostBook: 'lost_book_report_id',
  Other: 'service_charge_id',
}

const PH_MOBILE_REGEX = /^09[0-9]{9}$/
const MOCK_PIN_REGEX = /^[0-9]{4}$/

export function parseMockMobile(value: unknown): string {
  if (typeof value !== 'string') {
    throw new HttpError(422, 'MOCK_GCASH_MOBILE_INVALID', 'Enter a valid 11-digit mobile number starting with 09.')
  }
  let digits = value.replace(/[\s\-()]/g, '')
  if (digits.startsWith('+63')) digits = `0${digits.slice(3)}`
  else if (digits.startsWith('63') && digits.length === 12) digits = `0${digits.slice(2)}`
  if (!PH_MOBILE_REGEX.test(digits)) {
    throw new HttpError(422, 'MOCK_GCASH_MOBILE_INVALID', 'Enter a valid 11-digit mobile number starting with 09.')
  }
  return digits
}

/** Validates 4-digit mock PIN strictly in memory; never returns, stores, or logs the PIN. */
export function validateMockCredentialsInMemory(
  mobileNumber: string,
  pinValue: unknown,
  acceptAnyCredentials: boolean,
): void {
  if (typeof pinValue !== 'string' || !MOCK_PIN_REGEX.test(pinValue)) {
    throw new HttpError(422, 'MOCK_GCASH_PIN_INVALID', 'Enter a 4-digit mock PIN (practice only — never your real GCash MPIN).')
  }
  if (!acceptAnyCredentials) {
    const matched = MOCK_GCASH_DEMO_ACCOUNTS.some(
      account => account.mobileNumber === mobileNumber && account.pin === pinValue,
    )
    if (!matched) {
      throw new HttpError(422, 'MOCK_GCASH_CREDENTIALS_INVALID', 'Use one of the practice test numbers and its 4-digit mock PIN.')
    }
  }
}

function parseKind(value: unknown): GcashPaymentKind {
  if (value === 'Printing' || value === 'Fine' || value === 'LostBook' || value === 'Other') return value
  throw new HttpError(422, 'GCASH_KIND_INVALID', 'Choose a valid charge type (Printing, Fine, LostBook, or Other).')
}

function parseOptionalNote(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') {
    throw new HttpError(422, 'PRINT_REFUND_NOTE_INVALID', 'Enter a valid completion note (up to 500 characters).')
  }
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > 500 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed)) {
    throw new HttpError(422, 'PRINT_REFUND_NOTE_INVALID', 'Enter a valid completion note (up to 500 characters).')
  }
  return trimmed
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

function generateRefundNumber(): string {
  return `RF-${manilaDateStamp()}-${randomBytes(3).toString('hex').toUpperCase()}`
}

function rolePath(role: string, page: 'printing'): string {
  const normalized = role.toLowerCase()
  if (normalized === 'faculty') return `/faculty/${page}`
  return `/student/${page}`
}

async function generateUniqueMockGcashRef(q: Executor): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const suffix = String(randomInt(0, 10_000_000_000)).padStart(10, '0')
    const ref = `900${suffix}`
    await lockGcashReference(q, ref)
    const available = await checkGcashReferenceAvailability(q, ref)
    if (!available.available) continue
    const [usedInMock] = await q.execute<RowDataPacket[]>(
      'SELECT 1 AS found FROM mock_gcash_checkouts WHERE gcash_reference = ? LIMIT 1',
      [ref],
    )
    if (usedInMock.length > 0) continue
    const [usedInRefund] = await q.execute<RowDataPacket[]>(
      `SELECT 1 AS found FROM print_payment_refunds WHERE gcash_refund_reference = ? AND refund_status = 'Completed' LIMIT 1`,
      [ref],
    )
    if (usedInRefund.length > 0) continue
    return ref
  }
  throw new HttpError(503, 'MOCK_GCASH_REF_UNAVAILABLE', 'Could not generate a unique mock GCash reference. Please try again.')
}

type BillSnapshot = {
  kind: GcashPaymentKind
  targetId: number
  description: string
  remainingCentavos: bigint
  payable: boolean
  blockedReason: string | null
  raw: RowDataPacket
}

async function loadBillForUpdate(
  q: Executor,
  kind: GcashPaymentKind,
  targetId: number,
  userId: number,
): Promise<BillSnapshot | null> {
  if (kind === 'Printing') {
    const [exists] = await q.execute<RowDataPacket[]>(
      'SELECT request_id FROM print_requests WHERE request_id = ? AND user_id = ? FOR UPDATE',
      [targetId, userId],
    )
    if (!exists[0]) return null
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT pr.*, u.full_name, u.school_id, (${printingPaidSql()}) AS paid_amount
       FROM print_requests pr JOIN users u ON u.user_id = pr.user_id
       WHERE pr.request_id = ? AND pr.user_id = ? FOR UPDATE OF pr`,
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
      remainingCentavos: remaining,
      payable: blockedReason === null,
      blockedReason,
      raw: row,
    }
  }

  if (kind === 'Fine') {
    const [exists] = await q.execute<RowDataPacket[]>(
      'SELECT fine_id FROM fines WHERE fine_id = ? AND user_id = ? FOR UPDATE',
      [targetId, userId],
    )
    if (!exists[0]) return null
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT f.*,
         COALESCE((SELECT SUM(a.amount_allocated) FROM fine_payment_allocations a
           JOIN fine_payment_receipts r ON r.fine_payment_receipt_id = a.fine_payment_receipt_id
           WHERE a.fine_id = f.fine_id AND r.receipt_status = 'Issued'), 0) AS paid_amount,
         COALESCE((SELECT SUM(amount_adjusted) FROM fine_adjustments WHERE fine_id = f.fine_id), 0) AS adjusted_amount,
         COALESCE(f.fine_type = 'Overdue' AND bt.transaction_status IN ('Borrowed', 'Overdue') AND bt.lost_confirmed_at IS NULL, false) AS accruing
       FROM fines f
       LEFT JOIN borrow_transactions bt ON bt.transaction_id = f.transaction_id
       WHERE f.fine_id = ? AND f.user_id = ? FOR UPDATE OF f`,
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
      remainingCentavos: remaining,
      payable: blockedReason === null,
      blockedReason,
      raw: row,
    }
  }

  if (kind === 'LostBook') {
    const [exists] = await q.execute<RowDataPacket[]>(
      'SELECT lost_book_report_id FROM lost_book_reports WHERE lost_book_report_id = ? AND user_id = ? FOR UPDATE',
      [targetId, userId],
    )
    if (!exists[0]) return null
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT l.*,
         COALESCE((SELECT SUM(a.amount_allocated) FROM fine_payment_allocations a
           JOIN fine_payment_receipts r ON r.fine_payment_receipt_id = a.fine_payment_receipt_id
           WHERE a.fine_id = l.fine_id AND r.receipt_status = 'Issued'), 0) AS paid_amount,
         COALESCE((SELECT SUM(amount_adjusted) FROM fine_adjustments WHERE fine_id = l.fine_id), 0) AS adjusted_amount
       FROM lost_book_reports l
       WHERE l.lost_book_report_id = ? AND l.user_id = ? FOR UPDATE OF l`,
      [targetId, userId],
    )
    const row = rows[0]
    if (!row) return null
    const assessed = toCentavos(row.replacement_charge)
    const paid = toCentavos(row.paid_amount)
    const adjusted = toCentavos(row.adjusted_amount)
    const deducted = paid + adjusted
    const remaining = assessed > deducted ? assessed - deducted : 0n
    let blockedReason: string | null = null
    if (row.report_status === 'Cancelled' || row.report_status === 'Resolved') {
      blockedReason = 'This lost-book report is already closed.'
    } else if (remaining <= 0n || row.payment_status === 'Paid') {
      blockedReason = 'This lost-book charge is already paid.'
    }
    return {
      kind,
      targetId,
      description: 'Lost-book replacement charge',
      remainingCentavos: remaining,
      payable: blockedReason === null,
      blockedReason,
      raw: row,
    }
  }

  const [exists] = await q.execute<RowDataPacket[]>(
    'SELECT charge_id FROM library_service_charges WHERE charge_id = ? AND user_id = ? FOR UPDATE',
    [targetId, userId],
  )
  if (!exists[0]) return null
  const [rows] = await q.execute<RowDataPacket[]>(
    `SELECT sc.*, (${serviceChargePaidSql()}) AS paid_amount
     FROM library_service_charges sc
     WHERE sc.charge_id = ? AND sc.user_id = ? FOR UPDATE OF sc`,
    [targetId, userId],
  )
  const row = rows[0]
  if (!row) return null
  const assessed = toCentavos(row.amount_assessed)
  const paid = toCentavos(row.paid_amount)
  const remaining = assessed > paid ? assessed - paid : 0n
  let blockedReason: string | null = null
  if (row.charge_status === 'Waived' || row.charge_status === 'Cancelled') {
    blockedReason = 'This service charge is closed and does not require payment.'
  } else if (remaining <= 0n) {
    blockedReason = 'This service charge is already paid.'
  }
  return {
    kind,
    targetId,
    description: String(row.description || 'Library service charge'),
    remainingCentavos: remaining,
    payable: blockedReason === null,
    blockedReason,
    raw: row,
  }
}

export type MockGcashCheckoutDto = {
  checkoutId: string
  direction: 'BorrowerPayment' | 'AdminRefund'
  kind: GcashPaymentKind | 'PrintingRefund'
  targetId: number | null
  printRefundId: string | null
  gcashReference: string
  amountPhp: number
  amountCentavos: number
  senderMaskedMobile: string
  recipientLabel: string
  status: 'ReceiptGenerated' | 'SentToAdmin' | 'Settled'
  submissionId: string | null
  receiptId: number | null
  receiptImageUrl: string
  receiptDownloadUrl: string
  createdAt: unknown
  sentAt: unknown
}

function mapMockCheckout(row: RowDataPacket): MockGcashCheckoutDto {
  const checkoutId = String(row.mock_checkout_id)
  const direction = String(row.direction) as 'BorrowerPayment' | 'AdminRefund'
  const receiptId =
    row.print_receipt_id != null
      ? Number(row.print_receipt_id)
      : row.fine_payment_receipt_id != null
        ? Number(row.fine_payment_receipt_id)
        : row.service_payment_id != null
          ? Number(row.service_payment_id)
          : null
  const baseImageUrl =
    direction === 'AdminRefund' && row.print_refund_id
      ? `/api/v1/admin/printing/refunds/${String(row.print_refund_id)}/proof-image`
      : `/api/v1/user/payments/mock-gcash/${checkoutId}/receipt-image`
  return {
    checkoutId,
    direction,
    kind: String(row.kind) as GcashPaymentKind | 'PrintingRefund',
    targetId: row.target_id != null ? Number(row.target_id) : null,
    printRefundId: row.print_refund_id ? String(row.print_refund_id) : null,
    gcashReference: String(row.gcash_reference),
    amountPhp: Number(row.amount_php),
    amountCentavos: Number(toCentavos(row.amount_php)),
    senderMaskedMobile: String(row.sender_masked_mobile),
    recipientLabel: String(row.recipient_label),
    status: String(row.status) as 'ReceiptGenerated' | 'SentToAdmin' | 'Settled',
    submissionId: row.gcash_submission_id ? String(row.gcash_submission_id) : null,
    receiptId,
    receiptImageUrl: baseImageUrl,
    receiptDownloadUrl: `${baseImageUrl}?download=1`,
    createdAt: row.created_at,
    sentAt: row.sent_at ?? null,
  }
}

export function createMockGcashService(
  pool: Pool = db,
  storage: ProofStorage = paymentProofStorage,
  availability: GcashAvailabilityService = gcashAvailability,
  receiptDelivery: ReceiptDeliveryService = receiptDeliveryService,
  settlementDeps: SettlementDeps = { recomputeFineStatus, refreshClearance },
) {
  async function transaction<T>(fn: (q: PoolConnection) => Promise<T>): Promise<T> {
    const q = await pool.getConnection()
    try {
      await q.beginTransaction()
      const value = await fn(q)
      await q.commit()
      return value
    } catch (error) {
      await q.rollback()
      throw error
    } finally {
      q.release()
    }
  }

  async function requireBorrower(q: Executor, actor: GcashActor) {
    const accountId = positiveId(actor.accountId)
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT a.account_id, a.user_id, a.role, u.full_name, u.school_id
       FROM accounts a JOIN users u ON u.user_id = a.user_id
       WHERE a.account_id = ? AND a.role IN ('Student', 'Faculty')
         AND a.account_status = 'Active' AND u.account_status = 'Active'`,
      [accountId],
    )
    if (!rows[0]) throw new HttpError(403, 'BORROWER_ACCOUNT_REQUIRED', 'Only active Student and Faculty accounts can pay bills here.')
    return {
      accountId: Number(rows[0].account_id),
      userId: Number(rows[0].user_id),
      role: String(rows[0].role),
      fullName: String(rows[0].full_name),
      schoolId: String(rows[0].school_id),
    }
  }

  async function requireLibrarian(q: Executor, actor: GcashActor) {
    const accountId = positiveId(actor.accountId)
    await requireLibraryActor(q, accountId, 'library.manage')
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

  async function requireDesk(q: Executor, actor: GcashActor) {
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

  async function notifyReviewers(
    q: PoolConnection,
    kind: GcashPaymentKind,
    submissionId: string,
    payerName: string,
    amountPhp: string,
  ) {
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
        title: `Mock GCash payment awaiting verification (${kind})`,
        body: `${payerName} sent a ₱${amountPhp} Mock GCash receipt for review.`,
        triggerType: 'gcash_payment_submitted',
        sourceType: 'gcash_submission',
        sourceId: 0,
        actionPath,
        priority: 'Normal',
        dedupeKey: `gcash-sub:${submissionId}:${reviewer.user_id}`,
      })
    }
  }

  async function settleBorrowerBillAutoVerify(
    q: PoolConnection,
    borrower: { accountId: number; userId: number; fullName: string; schoolId: string },
    bill: BillSnapshot,
    gcashReference: string,
    submissionId: string,
    amountPhp: string,
  ): Promise<{ printReceiptId: number | null; fineReceiptId: number | null; servicePaymentId: number | null }> {
    const stamp = manilaDateStamp()
    if (bill.kind === 'Printing') {
      const row = bill.raw
      const receiptNumber = `PG-${stamp}-${randomBytes(3).toString('hex').toUpperCase()}`
      const verificationCode = randomBytes(6).toString('hex').toUpperCase()
      const [inserted] = await q.execute<ResultSetHeader>(
        `INSERT INTO print_payment_receipts (
           print_cash_payment_id, request_id, user_id, receipt_number, verification_code,
           receipt_status, student_name_snapshot, school_id_snapshot, file_name_snapshot,
           page_count_snapshot, copies_snapshot, total_sheets_snapshot, print_type_snapshot,
           paper_size_snapshot, amount_received, payment_method, received_by_user_id,
           received_by_name_snapshot, gcash_reference, gcash_submission_id,
           confirmation_source, transaction_fee_centavos
         ) VALUES (NULL, ?, ?, ?, ?, 'Issued', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'GCash', NULL, 'Mock GCash (Practice)', ?, ?, 'MockGCash', 0)
         RETURNING print_receipt_id`,
        [
          bill.targetId,
          borrower.userId,
          receiptNumber,
          verificationCode,
          String(row.full_name || borrower.fullName),
          String(row.school_id || borrower.schoolId),
          String(row.file_name || 'Document'),
          Number(row.page_count ?? 1),
          Number(row.copies ?? 1),
          Number(row.total_sheets ?? 1),
          String(row.print_type || 'Black & White'),
          String(row.paper_size || 'A4'),
          amountPhp,
          gcashReference,
          submissionId,
        ],
      )
      await q.execute(
        `UPDATE print_requests SET payment_status = 'Paid', updated_at = NOW() WHERE request_id = ?`,
        [bill.targetId],
      )
      return {
        printReceiptId: Number(inserted.rows[0].print_receipt_id),
        fineReceiptId: null,
        servicePaymentId: null,
      }
    }

    if (bill.kind === 'Fine' || bill.kind === 'LostBook') {
      const fineId = bill.kind === 'Fine' ? bill.targetId : Number(bill.raw.fine_id)
      const receiptNumber = `FG-${stamp}-${randomBytes(3).toString('hex').toUpperCase()}`
      const [inserted] = await q.execute<ResultSetHeader>(
        `INSERT INTO fine_payment_receipts (
           receipt_number, request_key, user_id, amount_received, payment_method,
           received_by_user_id, receipt_status, gcash_reference, gcash_submission_id,
           confirmation_source, transaction_fee_centavos
         ) VALUES (?, ?, ?, ?, 'GCash', NULL, 'Issued', ?, ?, 'MockGCash', 0)
         RETURNING fine_payment_receipt_id`,
        [receiptNumber, `mock-gcash:${submissionId}`, borrower.userId, amountPhp, gcashReference, submissionId],
      )
      const fineReceiptId = Number(inserted.rows[0].fine_payment_receipt_id)
      if (fineId) {
        await q.execute(
          `INSERT INTO fine_payment_allocations (fine_payment_receipt_id, fine_id, amount_allocated) VALUES (?, ?, ?)`,
          [fineReceiptId, fineId, amountPhp],
        )
        await settlementDeps.recomputeFineStatus(q as never, fineId)
      }
      if (bill.kind === 'LostBook') {
        await q.execute(
          `UPDATE lost_book_reports SET payment_status = 'Paid', report_status = 'Resolved', updated_at = NOW()
           WHERE lost_book_report_id = ?`,
          [bill.targetId],
        )
      }
      await settlementDeps.refreshClearance(q as never, borrower.userId)
      return { printReceiptId: null, fineReceiptId, servicePaymentId: null }
    }

    const receiptNumber = `SG-${stamp}-${randomBytes(3).toString('hex').toUpperCase()}`
    const [inserted] = await q.execute<ResultSetHeader>(
      `INSERT INTO library_service_cash_payments (
         charge_id, user_id, receipt_number, amount_received, payment_method,
         gcash_reference, gcash_submission_id, receipt_status
       ) VALUES (?, ?, ?, ?, 'GCash', ?, ?, 'Issued')
       RETURNING service_payment_id`,
      [bill.targetId, borrower.userId, receiptNumber, amountPhp, gcashReference, submissionId],
    )
    return {
      printReceiptId: null,
      fineReceiptId: null,
      servicePaymentId: Number(inserted.rows[0].service_payment_id),
    }
  }

  return {
    getDemoAccountsForClient(acceptAnyCredentials: boolean) {
      if (acceptAnyCredentials) return []
      return MOCK_GCASH_DEMO_ACCOUNTS.map(account => ({
        label: account.label,
        mobileNumber: account.mobileNumber,
        pinHint: account.pin,
      }))
    },

    async findPendingBorrowerCheckout(userId: number, kind: GcashPaymentKind, targetId: number): Promise<MockGcashCheckoutDto | null> {
      try {
        const [rows] = await pool.execute<RowDataPacket[]>(
          `SELECT * FROM mock_gcash_checkouts
           WHERE user_id = ? AND direction = 'BorrowerPayment' AND kind = ? AND target_id = ?
             AND status = 'ReceiptGenerated'
           ORDER BY created_at DESC LIMIT 1`,
          [userId, kind, targetId],
        )
        return rows[0] ? mapMockCheckout(rows[0]) : null
      } catch {
        return null
      }
    },

    async findPendingForAccount(accountId: number | undefined, kind: GcashPaymentKind, targetId: number): Promise<MockGcashCheckoutDto | null> {
      if (!accountId || !Number.isInteger(accountId) || accountId <= 0) return null
      try {
        const [rows] = await pool.execute<RowDataPacket[]>(
          `SELECT * FROM mock_gcash_checkouts
           WHERE account_id = ? AND direction = 'BorrowerPayment' AND kind = ? AND target_id = ?
             AND status = 'ReceiptGenerated'
           ORDER BY created_at DESC LIMIT 1`,
          [accountId, kind, targetId],
        )
        return rows[0] ? mapMockCheckout(rows[0]) : null
      } catch {
        return null
      }
    },

    async borrowerMockPay(actor: GcashActor, body: Record<string, unknown>): Promise<MockGcashCheckoutDto> {
      const kind = parseKind(body.kind)
      const targetId = positiveId(body.targetId ?? body.target_id)
      const requestKey = paymentId(body.requestKey ?? body.request_key)
      const mobileNumber = parseMockMobile(body.mobileNumber ?? body.mobile_number)
      const config = await availability.getReceiverConfig()
      if (!config.enabled) {
        throw new HttpError(409, 'GCASH_UNAVAILABLE', 'GCash payments are temporarily unavailable. Please pay at the library counter.')
      }
      if (config.checkoutMode === 'ManualReceipt') {
        throw new HttpError(409, 'MOCK_GCASH_DISABLED', 'Mock GCash checkout is disabled. Please upload a GCash receipt instead.')
      }

      // Validate PIN strictly in memory and never pass it further.
      validateMockCredentialsInMemory(mobileNumber, body.pin, config.mockAcceptAnyCredentials)
      const maskedMobile = maskPhMobile(mobileNumber)
      const recipientLabel = config.accountName || 'STI College Ormoc Library'

      const storedKeys: string[] = []
      try {
        return await transaction(async q => {
          const borrower = await requireBorrower(q, actor)

          // Idempotent retry on (account_id, request_key)
          const [retryRows] = await q.execute<RowDataPacket[]>(
            `SELECT * FROM mock_gcash_checkouts WHERE account_id = ? AND request_key = ? LIMIT 1`,
            [borrower.accountId, requestKey],
          )
          if (retryRows[0]) {
            const existing = mapMockCheckout(retryRows[0])
            if (existing.direction !== 'BorrowerPayment' || existing.kind !== kind || existing.targetId !== targetId) {
              throw new HttpError(409, 'MOCK_GCASH_RETRY_MISMATCH', 'This mock payment request was already created for a different bill.')
            }
            return existing
          }

          const bill = await loadBillForUpdate(q, kind, targetId, borrower.userId)
          if (!bill) throw new HttpError(404, 'PAYMENT_BILL_NOT_FOUND', 'The selected charge was not found.')
          if (!bill.payable || bill.remainingCentavos <= 0n) {
            throw new HttpError(409, 'PAYMENT_BILL_NOT_PAYABLE', bill.blockedReason || 'This charge cannot be paid right now.')
          }

          const [pendingSub] = await q.execute<RowDataPacket[]>(
            `SELECT submission_id FROM gcash_payment_submissions
             WHERE ${TARGET_COLUMN[kind]} = ? AND review_status = 'Pending' LIMIT 1`,
            [targetId],
          )
          if (pendingSub[0]) {
            throw new HttpError(409, 'GCASH_SUBMISSION_PENDING', 'A GCash payment is already awaiting staff verification for this charge.')
          }

          const amountPhp = centavosToPhpString(bill.remainingCentavos)
          const gcashReference = await generateUniqueMockGcashRef(q)
          const normalized = await generateMockGcashReceiptPng({
            kind: 'BorrowerPayment',
            recipientLabel,
            senderMaskedMobile: maskedMobile,
            payerName: borrower.fullName,
            description: `${kind} — ${bill.description}`,
            amountPhp: Number(amountPhp),
            gcashReference,
          })

          const checkoutKey = `payment-proofs/${randomUUID()}.png`
          await storage.put(checkoutKey, normalized.contents)
          storedKeys.push(checkoutKey)

          let submissionId: string | null = null
          let status: 'ReceiptGenerated' | 'Settled' = 'ReceiptGenerated'
          let printReceiptId: number | null = null
          let fineReceiptId: number | null = null
          let servicePaymentId: number | null = null

          if (config.mockAutoVerify) {
            const submissionKey = `payment-proofs/${randomUUID()}.png`
            await storage.put(submissionKey, normalized.contents)
            storedKeys.push(submissionKey)
            const [subInserted] = await q.execute<ResultSetHeader>(
              `INSERT INTO gcash_payment_submissions (
                 account_id, user_id, ${TARGET_COLUMN[kind]}, amount_php, gcash_reference, sender_mobile,
                 receipt_storage_key, mime_type, byte_size, sha256, review_status,
                 reviewed_by_user_id, reviewed_at, review_note, request_key
               ) VALUES (?, ?, ?, ?, ?, NULL, ?, 'image/png', ?, ?, 'Verified', ?, NOW(), 'Auto-verified via Mock GCash', ?)
               RETURNING submission_id`,
              [
                borrower.accountId,
                borrower.userId,
                targetId,
                amountPhp,
                gcashReference,
                submissionKey,
                normalized.contents.length,
                normalized.sha256,
                borrower.userId,
                requestKey,
              ],
            )
            submissionId = String(subInserted.rows[0].submission_id)
            await q.execute(
              `INSERT INTO gcash_payment_events (submission_id, actor_account_id, event_type, details)
               VALUES (?, ?, 'Verified', ?::jsonb)`,
              [submissionId, borrower.accountId, JSON.stringify({ source: 'MockGCashAutoVerify', gcashReference, amountPhp })],
            )
            const settled = await settleBorrowerBillAutoVerify(q, borrower, bill, gcashReference, submissionId, amountPhp)
            printReceiptId = settled.printReceiptId
            fineReceiptId = settled.fineReceiptId
            servicePaymentId = settled.servicePaymentId
            status = 'Settled'
          }

          const [inserted] = await q.execute<ResultSetHeader>(
            `INSERT INTO mock_gcash_checkouts (
               direction, account_id, user_id, request_key, kind, target_id,
               sender_masked_mobile, recipient_label, amount_php, gcash_reference,
               status, receipt_storage_key, receipt_mime_type, receipt_byte_size, receipt_sha256,
               gcash_submission_id, print_receipt_id, fine_payment_receipt_id, service_payment_id, sent_at
             ) VALUES ('BorrowerPayment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'image/png', ?, ?, ?, ?, ?, ?, ?)
             RETURNING *`,
            [
              borrower.accountId,
              borrower.userId,
              requestKey,
              kind,
              targetId,
              maskedMobile,
              recipientLabel,
              amountPhp,
              gcashReference,
              status,
              checkoutKey,
              normalized.contents.length,
              normalized.sha256,
              submissionId,
              printReceiptId,
              fineReceiptId,
              servicePaymentId,
              status === 'Settled' ? new Date() : null,
            ],
          )
          return mapMockCheckout(inserted.rows[0] as RowDataPacket)
        })
      } catch (error) {
        for (const key of storedKeys) {
          await storage.remove(key).catch(() => {})
        }
        throw error
      }
    },

    async borrowerSendReceiptToAdmin(actor: GcashActor, rawCheckoutId: unknown) {
      const checkoutId = paymentId(rawCheckoutId)
      let submissionStorageKey: string | null = null
      try {
        return await transaction(async q => {
          const borrower = await requireBorrower(q, actor)
          const [rows] = await q.execute<RowDataPacket[]>(
            `SELECT * FROM mock_gcash_checkouts
             WHERE mock_checkout_id = ? AND user_id = ? AND direction = 'BorrowerPayment'
             FOR UPDATE`,
            [checkoutId, borrower.userId],
          )
          const row = rows[0]
          if (!row) {
            throw new HttpError(404, 'MOCK_GCASH_CHECKOUT_NOT_FOUND', 'The mock GCash receipt was not found.')
          }

          // Idempotent if already sent or settled
          if ((row.status === 'SentToAdmin' || row.status === 'Settled') && row.gcash_submission_id) {
            return {
              checkout: mapMockCheckout(row),
              submissionId: String(row.gcash_submission_id),
            }
          }

          const kind = parseKind(row.kind)
          const targetId = Number(row.target_id)
          const bill = await loadBillForUpdate(q, kind, targetId, borrower.userId)
          if (!bill) throw new HttpError(404, 'PAYMENT_BILL_NOT_FOUND', 'The selected charge was not found.')
          if (!bill.payable || bill.remainingCentavos <= 0n) {
            throw new HttpError(409, 'PAYMENT_BILL_NOT_PAYABLE', bill.blockedReason || 'This charge is no longer payable.')
          }

          const [pendingSub] = await q.execute<RowDataPacket[]>(
            `SELECT submission_id FROM gcash_payment_submissions
             WHERE ${TARGET_COLUMN[kind]} = ? AND review_status = 'Pending' LIMIT 1`,
            [targetId],
          )
          if (pendingSub[0]) {
            throw new HttpError(409, 'GCASH_SUBMISSION_PENDING', 'A GCash payment is already awaiting staff verification for this charge.')
          }

          const imageBuffer = await storage.read(String(row.receipt_storage_key))
          submissionStorageKey = `payment-proofs/${randomUUID()}.png`
          await storage.put(submissionStorageKey, imageBuffer)

          const amountPhp = Number(row.amount_php).toFixed(2)
          const gcashReference = String(row.gcash_reference)
          const [subInserted] = await q.execute<ResultSetHeader>(
            `INSERT INTO gcash_payment_submissions (
               account_id, user_id, ${TARGET_COLUMN[kind]}, amount_php, gcash_reference, sender_mobile,
               receipt_storage_key, mime_type, byte_size, sha256, request_key
             ) VALUES (?, ?, ?, ?, ?, NULL, ?, 'image/png', ?, ?, ?)
             RETURNING submission_id`,
            [
              borrower.accountId,
              borrower.userId,
              targetId,
              amountPhp,
              gcashReference,
              submissionStorageKey,
              Number(row.receipt_byte_size),
              String(row.receipt_sha256),
              String(row.request_key),
            ],
          )
          const submissionId = String(subInserted.rows[0].submission_id)

          await q.execute(
            `INSERT INTO gcash_payment_events (submission_id, actor_account_id, event_type, details)
             VALUES (?, ?, 'Submitted', ?::jsonb)`,
            [
              submissionId,
              borrower.accountId,
              JSON.stringify({
                source: 'MockGCash',
                mockCheckoutId: checkoutId,
                kind,
                targetId,
                amountPhp,
                gcashReference,
              }),
            ],
          )

          await notifyReviewers(q, kind, submissionId, borrower.fullName, amountPhp)

          const [updated] = await q.execute<ResultSetHeader>(
            `UPDATE mock_gcash_checkouts
             SET status = 'SentToAdmin', gcash_submission_id = ?, sent_at = NOW()
             WHERE mock_checkout_id = ?
             RETURNING *`,
            [submissionId, checkoutId],
          )

          return {
            checkout: mapMockCheckout(updated.rows[0] as RowDataPacket),
            submissionId,
          }
        })
      } catch (error) {
        if (submissionStorageKey) {
          await storage.remove(submissionStorageKey).catch(() => {})
        }
        throw error
      }
    },

    async readReceiptImage(actor: GcashActor, rawCheckoutId: unknown, scope: 'borrower' | 'staff'): Promise<Buffer> {
      const checkoutId = paymentId(rawCheckoutId)
      if (scope === 'borrower') {
        const borrower = await requireBorrower(pool, actor)
        const [rows] = await pool.execute<RowDataPacket[]>(
          `SELECT receipt_storage_key FROM mock_gcash_checkouts
           WHERE mock_checkout_id = ? AND user_id = ?`,
          [checkoutId, borrower.userId],
        )
        if (!rows[0]) throw new HttpError(404, 'MOCK_GCASH_CHECKOUT_NOT_FOUND', 'The mock GCash receipt was not found.')
        return storage.read(String(rows[0].receipt_storage_key))
      }

      const desk = await requireDesk(pool, actor)
      const [rows] = await pool.execute<RowDataPacket[]>(
        `SELECT receipt_storage_key, kind FROM mock_gcash_checkouts WHERE mock_checkout_id = ?`,
        [checkoutId],
      )
      if (!rows[0]) throw new HttpError(404, 'MOCK_GCASH_CHECKOUT_NOT_FOUND', 'The mock GCash receipt was not found.')
      if (desk.role === 'Staff' && rows[0].kind !== 'Printing') {
        throw new HttpError(403, 'STAFF_PRINTING_PAYMENTS_ONLY', 'Staff may view only printing payments.')
      }
      return storage.read(String(rows[0].receipt_storage_key))
    },

    async librarianMockPayRefund(actor: GcashActor, rawRefundId: unknown, body: Record<string, unknown>) {
      const refundId = paymentId(rawRefundId)
      const requestKey = paymentId(body.requestKey ?? body.request_key)
      const mobileNumber = parseMockMobile(body.mobileNumber ?? body.mobile_number)
      const note = parseOptionalNote(body.note ?? body.completionNote ?? body.completion_note)
      const sendReceiptToUser =
        body.sendReceiptToUser === undefined && body.send_receipt_to_user === undefined
          ? true
          : body.sendReceiptToUser === true ||
            body.sendReceiptToUser === 'true' ||
            body.send_receipt_to_user === true ||
            body.send_receipt_to_user === 'true'
      const rawChannel = body.deliveryChannel ?? body.delivery_channel ?? 'InApp'
      const deliveryChannel = rawChannel === 'Email' || rawChannel === 'Both' ? rawChannel : 'InApp'

      const config = await availability.getReceiverConfig()
      // Validate PIN strictly in memory; never persist or log.
      validateMockCredentialsInMemory(mobileNumber, body.pin, config.mockAcceptAnyCredentials)
      const maskedLibraryMobile = maskPhMobile(mobileNumber)
      const senderLabel = config.accountName || 'STI College Ormoc Library'

      const storedKeys: string[] = []
      let committed: {
        refundId: string
        refundNumber: string
        requestId: number
        refundAmountPhp: number
        gcashRefundReference: string
        mockCheckout: MockGcashCheckoutDto
        alreadyCompleted: boolean
      }

      try {
        committed = await transaction(async q => {
          const librarian = await requireLibrarian(q, actor)

          // Idempotent retry on (account_id, request_key)
          const [retryRows] = await q.execute<RowDataPacket[]>(
            `SELECT * FROM mock_gcash_checkouts WHERE account_id = ? AND request_key = ? LIMIT 1`,
            [librarian.accountId, requestKey],
          )
          if (retryRows[0]) {
            const existing = mapMockCheckout(retryRows[0])
            if (existing.direction !== 'AdminRefund' || existing.printRefundId !== refundId) {
              throw new HttpError(409, 'MOCK_GCASH_RETRY_MISMATCH', 'This mock refund request was already submitted for a different refund.')
            }
            const [refRows] = await q.execute<RowDataPacket[]>(
              `SELECT refund_id, refund_number, request_id, refund_amount_php, gcash_refund_reference
               FROM print_payment_refunds WHERE refund_id = ?`,
              [refundId],
            )
            return {
              refundId,
              refundNumber: String(refRows[0]?.refund_number ?? ''),
              requestId: Number(refRows[0]?.request_id ?? 0),
              refundAmountPhp: Number(refRows[0]?.refund_amount_php ?? existing.amountPhp),
              gcashRefundReference: String(refRows[0]?.gcash_refund_reference ?? existing.gcashReference),
              mockCheckout: existing,
              alreadyCompleted: true,
            }
          }

          const [rows] = await q.execute<RowDataPacket[]>(
            `SELECT r.*, pr.job_status, pr.file_name, u.full_name AS student_name, u.user_role
             FROM print_payment_refunds r
             JOIN print_requests pr ON pr.request_id = r.request_id
             JOIN users u ON u.user_id = r.user_id
             WHERE r.refund_id = ? FOR UPDATE OF r, pr`,
            [refundId],
          )
          const row = rows[0]
          if (!row) throw new HttpError(404, 'PRINT_REFUND_NOT_FOUND', 'The printing refund request was not found.')
          if (String(row.refund_method) !== 'GCash') {
            throw new HttpError(409, 'PRINT_REFUND_NOT_GCASH', 'Mock GCash payout is only available for GCash printing refunds.')
          }
          if (!['Requested', 'Approved'].includes(String(row.refund_status))) {
            throw new HttpError(409, 'PRINT_REFUND_STATE_INVALID', 'Only open refund requests can be completed.')
          }
          if (String(row.job_status) === 'Completed') {
            throw new HttpError(409, 'PRINT_REFUND_COMPLETED_JOB', 'A completed print job cannot be refunded.')
          }

          const gcashRef = await generateUniqueMockGcashRef(q)
          const refundNumber = generateRefundNumber()
          const refundAmountPhp = Number(row.refund_amount_php)
          const recipientName = String(row.recipient_gcash_name || row.student_name || 'Borrower')
          const recipientMaskedMobile = maskPhMobile(String(row.recipient_gcash_mobile || ''))

          const normalized = await generateMockGcashReceiptPng({
            kind: 'AdminRefund',
            senderLabel,
            senderMaskedMobile: maskedLibraryMobile,
            recipientName,
            recipientMaskedMobile,
            refundNumber,
            description: `Request #${Number(row.request_id)} — ${String(row.file_name)}`,
            amountPhp: refundAmountPhp,
            gcashReference: gcashRef,
          })

          const refundProofKey = `payment-proofs/${randomUUID()}.png`
          const checkoutReceiptKey = `payment-proofs/${randomUUID()}.png`
          await storage.put(refundProofKey, normalized.contents)
          storedKeys.push(refundProofKey)
          await storage.put(checkoutReceiptKey, normalized.contents)
          storedKeys.push(checkoutReceiptKey)

          await q.execute(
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
                 proof_mime_type = 'image/png',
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
              refundProofKey,
              normalized.contents.length,
              normalized.sha256,
              refundId,
            ],
          )

          await q.execute(
            `UPDATE print_requests
             SET job_status = 'Cancelled', cancelled_at = NOW(), cancelled_reason = 'Refunded',
                 payment_status = 'Refunded', updated_at = NOW(), row_version = row_version + 1
             WHERE request_id = ?`,
            [row.request_id],
          )
          await q.execute(
            `INSERT INTO print_status_history (request_id, from_status, to_status, changed_by_user_id, reason)
             VALUES (?, ?, 'Cancelled', ?, 'Refunded')`,
            [row.request_id, row.job_status, librarian.userId],
          )
          await q.execute(
            `INSERT INTO print_payment_refund_events (refund_id, actor_account_id, event_type, details)
             VALUES (?, ?, 'Completed', ?::jsonb)`,
            [
              refundId,
              librarian.accountId,
              JSON.stringify({ source: 'MockGCash', refundNumber, gcashRefundReference: gcashRef, note }),
            ],
          )

          const [checkoutInserted] = await q.execute<ResultSetHeader>(
            `INSERT INTO mock_gcash_checkouts (
               direction, account_id, user_id, request_key, kind, target_id, print_refund_id,
               sender_masked_mobile, recipient_label, amount_php, gcash_reference,
               status, receipt_storage_key, receipt_mime_type, receipt_byte_size, receipt_sha256, sent_at
             ) VALUES ('AdminRefund', ?, ?, ?, 'PrintingRefund', ?, ?, ?, ?, ?, ?, 'Settled', ?, 'image/png', ?, ?, NOW())
             RETURNING *`,
            [
              librarian.accountId,
              librarian.userId,
              requestKey,
              Number(row.request_id),
              refundId,
              maskedLibraryMobile,
              `${recipientName} (${recipientMaskedMobile})`,
              refundAmountPhp.toFixed(2),
              gcashRef,
              checkoutReceiptKey,
              normalized.contents.length,
              normalized.sha256,
            ],
          )

          await insertUserNotice(q, {
            userId: Number(row.user_id),
            title: 'Printing refund completed — receipt sent',
            body: `Refund ${refundNumber}: PHP ${refundAmountPhp.toFixed(2)} returned via Mock GCash (Ref. ${gcashRef}) for ${String(row.file_name)}.`,
            triggerType: 'Printing Update',
            sourceType: 'Print Request',
            sourceId: Number(row.request_id),
            actionPath: rolePath(String(row.user_role), 'printing'),
            priority: 'Important',
            dedupeKey: `print-refund:${refundId}:completed`,
          })

          return {
            refundId,
            refundNumber,
            requestId: Number(row.request_id),
            refundAmountPhp,
            gcashRefundReference: gcashRef,
            mockCheckout: mapMockCheckout(checkoutInserted.rows[0] as RowDataPacket),
            alreadyCompleted: false,
          }
        })
      } catch (error) {
        for (const key of storedKeys) {
          await storage.remove(key).catch(() => {})
        }
        throw error
      }

      let delivery: unknown = null
      if (!committed.alreadyCompleted && sendReceiptToUser) {
        delivery = await receiptDelivery
          .send(actor, {
            receiptKind: 'PrintingRefund',
            receiptId: committed.refundId,
            deliveryChannel,
            note,
            requestKey: randomUUID(),
          })
          .catch(() => null)
      }

      return {
        refundId: committed.refundId,
        refundNumber: committed.refundNumber,
        requestId: committed.requestId,
        refundAmountPhp: committed.refundAmountPhp,
        gcashRefundReference: committed.gcashRefundReference,
        proofImageUrl: `/api/v1/admin/printing/refunds/${committed.refundId}/proof-image`,
        proofDownloadUrl: `/api/v1/admin/printing/refunds/${committed.refundId}/proof-image?download=1`,
        pdfDownloadUrl: `/api/v1/admin/printing/refunds/${committed.refundId}/pdf?download=1`,
        mockCheckout: committed.mockCheckout,
        receiptDelivery: delivery,
      }
    },
  }
}

export const mockGcashService = createMockGcashService()
