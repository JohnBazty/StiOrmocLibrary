import { randomUUID } from 'node:crypto'
import { db, type Pool, type PoolConnection, type RowDataPacket } from '../../config/db.js'
import { SYSTEM_SHORT_NAME } from '../../config/branding.ts'
import { HttpError } from '../../core/http-error.ts'
import { requireLibraryActor } from '../../core/library-permissions.ts'
import { isSchoolEmailConfigured, sendSchoolReceiptEmail, type SchoolEmailAttachment } from '../auth/school-email.sender.ts'
import { createFineReceiptPdf } from '../fines/fines.pdf.ts'
import { insertUserNotice, rolePath } from '../notifications/user-notices.ts'
import { MAX_PAYMENT_PROOF_BYTES, normalizePaymentProof, paymentProofStorage, type ProofStorage } from '../printing/payment-proof.storage.ts'
import { createPrintingReceiptPdf } from '../printing/printing-receipt.pdf.ts'
import { createPrintingRefundPdf } from '../printing/printing-refund.pdf.ts'
import { maskPhMobile } from '../printing/printing-refunds.service.ts'
import { createServiceChargeReceiptPdf } from '../service-charges/service-charges.receipt.ts'
import { paymentId, positiveId } from './payments.validation.ts'

export type ReceiptDeliveryKind = 'Printing' | 'Fine' | 'ServiceCharge' | 'PrintingRefund'
export type ReceiptDeliveryChannel = 'InApp' | 'Email' | 'Both'
export type ReceiptDeliveryActor = { accountId?: number; role?: string }

export type ReceiptEmailGateway = {
  isConfigured: () => boolean
  sendReceiptEmail: typeof sendSchoolReceiptEmail
}

type Executor = Pick<Pool | PoolConnection, 'execute'>

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

const KIND_COLUMN: Record<ReceiptDeliveryKind, string> = {
  Printing: 'print_receipt_id',
  Fine: 'fine_payment_receipt_id',
  ServiceCharge: 'service_payment_id',
  PrintingRefund: 'print_refund_id',
}

function parseKind(value: unknown): ReceiptDeliveryKind {
  if (value === 'Printing' || value === 'Fine' || value === 'ServiceCharge' || value === 'PrintingRefund') return value
  throw new HttpError(422, 'RECEIPT_KIND_INVALID', 'Choose a valid receipt type (Printing, Fine, ServiceCharge, or PrintingRefund).')
}

function parseChannel(value: unknown): ReceiptDeliveryChannel {
  if (value === 'InApp' || value === 'Email' || value === 'Both') return value
  throw new HttpError(422, 'RECEIPT_CHANNEL_INVALID', 'Choose InApp, Email, or Both for receipt delivery.')
}

function parseNote(value: unknown): string | null {
  if (value === undefined || value === null) return null
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return null
  if (text.length > 500 || CONTROL_CHAR_REGEX.test(text)) {
    throw new HttpError(422, 'RECEIPT_NOTE_INVALID', 'Message note must be 500 characters or fewer.')
  }
  return text
}

function parseReceiptId(kind: ReceiptDeliveryKind, value: unknown): number | string {
  if (kind === 'PrintingRefund') {
    const text = typeof value === 'string' ? value.trim() : ''
    if (!UUID_REGEX.test(text)) throw new HttpError(422, 'RECEIPT_ID_INVALID', 'The printing refund ID is invalid.')
    return text
  }
  return positiveId(value)
}

function parseDeliveryId(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!UUID_REGEX.test(text)) throw new HttpError(422, 'RECEIPT_DELIVERY_INVALID', 'The receipt delivery ID is invalid.')
  return text
}

async function pdfToBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  const chunks: Buffer[] = []
  return new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer | Uint8Array) => chunks.push(Buffer.from(chunk)))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })
}

async function resolveStaffActor(q: Executor, actor: ReceiptDeliveryActor, kind: ReceiptDeliveryKind) {
  const accountId = positiveId(actor.accountId)
  await requireLibraryActor(q, accountId, 'desk.operate')
  const [rows] = await q.execute<RowDataPacket[]>(
    `SELECT a.account_id, a.user_id, a.role, u.full_name
     FROM accounts a
     JOIN users u ON u.user_id = a.user_id
     WHERE a.account_id = ? AND a.account_status = 'Active' AND u.account_status = 'Active'
     LIMIT 1`,
    [accountId],
  )
  if (!rows[0]) throw new HttpError(403, 'RECEIPT_DELIVERY_FORBIDDEN', 'Only active library personnel can send proof receipts.')
  const role = String(rows[0].role)
  if (role === 'Staff' && kind !== 'Printing') {
    throw new HttpError(403, 'STAFF_PRINTING_PAYMENTS_ONLY', 'Staff may send proof receipts only for printing payments.')
  }
  if (role !== 'Staff') {
    await requireLibraryActor(q, accountId, 'library.manage')
  }
  return {
    accountId: Number(rows[0].account_id),
    userId: Number(rows[0].user_id),
    role,
    fullName: String(rows[0].full_name),
  }
}

async function resolveBorrowerActor(q: Executor, actor: ReceiptDeliveryActor) {
  if (!['Student', 'Faculty'].includes(String(actor.role))) {
    throw new HttpError(403, 'RECEIPT_DELIVERY_BORROWER_ONLY', 'Use a Student or Faculty account to view your delivered receipts.')
  }
  const accountId = positiveId(actor.accountId)
  const [rows] = await q.execute<RowDataPacket[]>(
    `SELECT a.account_id, a.user_id, u.user_role
     FROM accounts a
     JOIN users u ON u.user_id = a.user_id
     WHERE a.account_id = ? AND a.role = ? AND a.account_status = 'Active' AND u.account_status = 'Active'
     LIMIT 1`,
    [accountId, actor.role],
  )
  if (!rows[0]) throw new HttpError(401, 'RECEIPT_DELIVERY_AUTH_REQUIRED', 'Sign in again to continue.')
  return { accountId: Number(rows[0].account_id), userId: Number(rows[0].user_id), userRole: String(rows[0].user_role) }
}

type TargetReceiptInfo = {
  kind: ReceiptDeliveryKind
  receiptId: number | string
  recipientUserId: number
  recipientName: string
  recipientSchoolId: string
  recipientRole: string
  recipientEmail: string | null
  recordNumber: string
  amountPhp: number
  paymentMethod: string
  gcashReference: string | null
  description: string
  notificationSourceId: number
  buildPdf: () => Promise<Buffer | null>
}

async function loadTargetReceipt(q: Executor, kind: ReceiptDeliveryKind, receiptId: number | string): Promise<TargetReceiptInfo> {
  if (kind === 'Printing') {
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT r.*, u.user_role, COALESCE(to_jsonb(u)->>'email', (SELECT to_jsonb(a)->>'email' FROM accounts a WHERE a.user_id = u.user_id LIMIT 1)) AS recipient_email
       FROM print_payment_receipts r
       JOIN users u ON u.user_id = r.user_id
       WHERE r.print_receipt_id = ? LIMIT 1`,
      [receiptId],
    )
    const row = rows[0]
    if (!row) throw new HttpError(404, 'RECEIPT_NOT_FOUND', 'The printing payment record was not found.')
    if (String(row.receipt_status) !== 'Issued') {
      throw new HttpError(409, 'RECEIPT_NOT_ISSUED', 'Only issued payment records can be sent to the user.')
    }
    return {
      kind,
      receiptId: Number(row.print_receipt_id),
      recipientUserId: Number(row.user_id),
      recipientName: String(row.student_name_snapshot),
      recipientSchoolId: String(row.school_id_snapshot),
      recipientRole: String(row.user_role ?? 'Student'),
      recipientEmail: row.recipient_email ? String(row.recipient_email) : null,
      recordNumber: String(row.receipt_number),
      amountPhp: Number(row.amount_received),
      paymentMethod: String(row.payment_method),
      gcashReference: row.gcash_reference ? String(row.gcash_reference) : null,
      description: String(row.file_name_snapshot ?? 'Printing payment'),
      notificationSourceId: Number(row.print_receipt_id),
      buildPdf: async () =>
        pdfToBuffer(
          createPrintingReceiptPdf({
            print_receipt_id: Number(row.print_receipt_id),
            request_id: Number(row.request_id),
            receipt_number: String(row.receipt_number),
            verification_code: String(row.verification_code),
            receipt_status: 'Issued',
            document_label: row.document_label ? String(row.document_label) : 'Payment Record',
            confirmation_source: row.confirmation_source ? String(row.confirmation_source) : 'Staff',
            transaction_fee_centavos: Number(row.transaction_fee_centavos ?? 0),
            student_name: String(row.student_name_snapshot),
            school_id: String(row.school_id_snapshot),
            file_name: String(row.file_name_snapshot),
            page_count: Number(row.page_count_snapshot),
            number_of_copies: Number(row.copies_snapshot),
            total_sheets: Number(row.total_sheets_snapshot),
            print_type: String(row.print_type_snapshot),
            paper_size: String(row.paper_size_snapshot),
            amount_received: Number(row.amount_received),
            payment_method: String(row.payment_method),
            gcash_reference: row.gcash_reference ? String(row.gcash_reference) : null,
            received_by: String(row.received_by_name_snapshot),
            received_at: row.received_at,
          }),
        ),
    }
  }

  if (kind === 'Fine') {
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT r.*, u.full_name, u.school_id, u.user_role,
              COALESCE(to_jsonb(u)->>'email', (SELECT to_jsonb(a)->>'email' FROM accounts a WHERE a.user_id = u.user_id LIMIT 1)) AS recipient_email,
              COALESCE(staff.full_name, 'Library personnel') AS received_by_name
       FROM fine_payment_receipts r
       JOIN users u ON u.user_id = r.user_id
       LEFT JOIN users staff ON staff.user_id = r.received_by_user_id
       WHERE r.fine_payment_receipt_id = ? LIMIT 1`,
      [receiptId],
    )
    const row = rows[0]
    if (!row) throw new HttpError(404, 'RECEIPT_NOT_FOUND', 'The fine payment record was not found.')
    if (String(row.receipt_status) !== 'Issued') {
      throw new HttpError(409, 'RECEIPT_NOT_ISSUED', 'Only issued payment records can be sent to the user.')
    }
    return {
      kind,
      receiptId: Number(row.fine_payment_receipt_id),
      recipientUserId: Number(row.user_id),
      recipientName: String(row.full_name),
      recipientSchoolId: String(row.school_id),
      recipientRole: String(row.user_role ?? 'Student'),
      recipientEmail: row.recipient_email ? String(row.recipient_email) : null,
      recordNumber: String(row.receipt_number ?? `FG-${row.fine_payment_receipt_id}`),
      amountPhp: Number(row.amount_received),
      paymentMethod: String(row.payment_method),
      gcashReference: row.gcash_reference ? String(row.gcash_reference) : null,
      description: 'Library fine payment',
      notificationSourceId: Number(row.fine_payment_receipt_id),
      buildPdf: async () =>
        pdfToBuffer(
          createFineReceiptPdf({
            receiptId: Number(row.fine_payment_receipt_id),
            receiptNumber: String(row.receipt_number ?? `FG-${row.fine_payment_receipt_id}`),
            documentLabel: 'Payment Record',
            confirmationSource: row.confirmation_source ? String(row.confirmation_source) : 'Staff',
            transactionFeeCentavos: Number(row.transaction_fee_centavos ?? 0),
            totalReceived: Number(row.amount_received),
            amountReceived: Number(row.amount_received),
            paymentMethod: String(row.payment_method),
            gcashReference: row.gcash_reference ? String(row.gcash_reference) : null,
            status: 'Issued',
            receivedBy: String(row.received_by_name),
            receivedAt: row.received_at,
            reversedBy: null,
            reversedAt: null,
            reversalReason: null,
            notes: row.notes ? String(row.notes) : null,
            student: { name: String(row.full_name), schoolId: String(row.school_id) },
            allocations: [
              {
                type: 'Fine',
                title: 'Library fine obligation',
                assessed: Number(row.amount_received),
                paid: Number(row.amount_received),
                balanceBefore: Number(row.amount_received),
                balanceAfter: 0,
              },
            ],
          }),
        ),
    }
  }

  if (kind === 'ServiceCharge') {
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT p.*, c.user_id, u.user_role,
              COALESCE(to_jsonb(u)->>'email', (SELECT to_jsonb(a)->>'email' FROM accounts a WHERE a.user_id = u.user_id LIMIT 1)) AS recipient_email
       FROM library_service_cash_payments p
       JOIN library_service_charges c ON c.charge_id = p.charge_id
       JOIN users u ON u.user_id = c.user_id
       WHERE p.service_payment_id = ? LIMIT 1`,
      [receiptId],
    )
    const row = rows[0]
    if (!row) throw new HttpError(404, 'RECEIPT_NOT_FOUND', 'The service charge payment record was not found.')
    if (String(row.receipt_status) !== 'Issued') {
      throw new HttpError(409, 'RECEIPT_NOT_ISSUED', 'Only issued payment records can be sent to the user.')
    }
    return {
      kind,
      receiptId: Number(row.service_payment_id),
      recipientUserId: Number(row.user_id),
      recipientName: String(row.student_name_snapshot),
      recipientSchoolId: String(row.school_id_snapshot),
      recipientRole: String(row.user_role ?? 'Student'),
      recipientEmail: row.recipient_email ? String(row.recipient_email) : null,
      recordNumber: String(row.receipt_number),
      amountPhp: Number(row.amount_paid),
      paymentMethod: String(row.payment_method ?? 'Cash'),
      gcashReference: row.gcash_reference ? String(row.gcash_reference) : null,
      description: String(row.description_snapshot ?? 'Library service charge'),
      notificationSourceId: Number(row.service_payment_id),
      buildPdf: async () =>
        pdfToBuffer(
          createServiceChargeReceiptPdf({
            servicePaymentId: Number(row.service_payment_id),
            chargeId: Number(row.charge_id),
            receiptNumber: String(row.receipt_number),
            verificationCode: String(row.verification_code),
            studentName: String(row.student_name_snapshot),
            schoolId: String(row.school_id_snapshot),
            description: String(row.description_snapshot),
            amountPaid: Number(row.amount_paid),
            paymentMethod: String(row.payment_method ?? 'Cash'),
            gcashReference: row.gcash_reference ? String(row.gcash_reference) : null,
            balanceBefore: Number(row.balance_before),
            balanceAfter: Number(row.balance_after),
            receivedBy: String(row.received_by_name_snapshot),
            receivedAt: String(row.received_at),
            status: 'Issued',
            reversedAt: null,
            reversalReason: null,
          }),
        ),
    }
  }

  // PrintingRefund
  const [rows] = await q.execute<RowDataPacket[]>(
    `SELECT r.*, u.full_name, u.school_id, u.user_role,
            COALESCE(to_jsonb(u)->>'email', (SELECT to_jsonb(a)->>'email' FROM accounts a WHERE a.user_id = u.user_id LIMIT 1)) AS recipient_email,
            pr.file_name,
            COALESCE(comp.full_name, 'Authorized Librarian') AS completed_by_name
     FROM print_payment_refunds r
     JOIN users u ON u.user_id = r.user_id
     JOIN print_requests pr ON pr.request_id = r.request_id
     LEFT JOIN users comp ON comp.user_id = r.completed_by_user_id
     WHERE r.refund_id = ? LIMIT 1`,
    [receiptId],
  )
  const row = rows[0]
  if (!row) throw new HttpError(404, 'RECEIPT_NOT_FOUND', 'The printing refund record was not found.')
  if (String(row.refund_status) !== 'Completed' || !row.refund_number) {
    throw new HttpError(409, 'RECEIPT_NOT_ISSUED', 'Only completed printing refunds can be sent as proof receipts.')
  }
  return {
    kind,
    receiptId: String(row.refund_id),
    recipientUserId: Number(row.user_id),
    recipientName: String(row.full_name),
    recipientSchoolId: String(row.school_id),
    recipientRole: String(row.user_role ?? 'Student'),
    recipientEmail: row.recipient_email ? String(row.recipient_email) : null,
    recordNumber: String(row.refund_number),
    amountPhp: Number(row.refund_amount_php),
    paymentMethod: String(row.refund_method),
    gcashReference: row.gcash_refund_reference ? String(row.gcash_refund_reference) : null,
    description: `Printing refund (${String(row.file_name)})`,
    notificationSourceId: Number(row.request_id),
    buildPdf: async () =>
      pdfToBuffer(
        createPrintingRefundPdf({
          refundNumber: String(row.refund_number),
          requestId: Number(row.request_id),
          studentName: String(row.full_name),
          schoolId: String(row.school_id),
          fileName: String(row.file_name),
          refundMethod: String(row.refund_method) as 'Cash' | 'GCash',
          refundAmountPhp: Number(row.refund_amount_php),
          reason: String(row.reason),
          recipientGcashName: row.recipient_gcash_name ? String(row.recipient_gcash_name) : null,
          recipientGcashMobileMasked: maskPhMobile(row.recipient_gcash_mobile ? String(row.recipient_gcash_mobile) : null),
          gcashRefundReference: row.gcash_refund_reference ? String(row.gcash_refund_reference) : null,
          completedBy: String(row.completed_by_name),
          completedAt: row.completed_at,
          completionNote: row.completion_note ? String(row.completion_note) : null,
        }),
      ),
  }
}

function mapDeliveryRow(row: RowDataPacket) {
  const receiptKind = String(row.receipt_kind) as ReceiptDeliveryKind
  const receiptId =
    receiptKind === 'Printing'
      ? Number(row.print_receipt_id)
      : receiptKind === 'Fine'
        ? Number(row.fine_payment_receipt_id)
        : receiptKind === 'ServiceCharge'
          ? Number(row.service_payment_id)
          : String(row.print_refund_id)
  return {
    deliveryId: String(row.delivery_id),
    receiptKind,
    receiptId,
    recipientUserId: Number(row.recipient_user_id),
    sentByUserId: Number(row.sent_by_user_id),
    sentByName: row.sent_by_name ? String(row.sent_by_name) : null,
    deliveryChannel: String(row.delivery_channel) as ReceiptDeliveryChannel,
    emailStatus: String(row.email_status) as 'NotRequested' | 'Sent' | 'Failed',
    emailErrorCode: row.email_error_code ? String(row.email_error_code) : null,
    messageNote: row.message_note ? String(row.message_note) : null,
    hasStaffProofImage: Boolean(row.proof_storage_key),
    recordNumber: row.record_number ? String(row.record_number) : null,
    amountPhp: row.amount_php != null ? Number(row.amount_php) : null,
    paymentMethod: row.payment_method ? String(row.payment_method) : null,
    gcashReference: row.gcash_reference ? String(row.gcash_reference) : null,
    sentAt: row.sent_at,
  }
}

const DELIVERY_SELECT = `
  SELECT d.*,
    sender.full_name AS sent_by_name,
    COALESCE(pr.receipt_number, fr.receipt_number, sp.receipt_number, rf.refund_number) AS record_number,
    COALESCE(pr.amount_received, fr.amount_received, sp.amount_paid, rf.refund_amount_php) AS amount_php,
    COALESCE(pr.payment_method, fr.payment_method, sp.payment_method, rf.refund_method) AS payment_method,
    COALESCE(pr.gcash_reference, fr.gcash_reference, sp.gcash_reference, rf.gcash_refund_reference) AS gcash_reference
  FROM payment_receipt_deliveries d
  LEFT JOIN users sender ON sender.user_id = d.sent_by_user_id
  LEFT JOIN print_payment_receipts pr ON pr.print_receipt_id = d.print_receipt_id
  LEFT JOIN fine_payment_receipts fr ON fr.fine_payment_receipt_id = d.fine_payment_receipt_id
  LEFT JOIN library_service_cash_payments sp ON sp.service_payment_id = d.service_payment_id
  LEFT JOIN print_payment_refunds rf ON rf.refund_id = d.print_refund_id`

export function createReceiptDeliveryService(
  database: Pool = db,
  storage: ProofStorage = paymentProofStorage,
  emailGateway: ReceiptEmailGateway = { isConfigured: isSchoolEmailConfigured, sendReceiptEmail: sendSchoolReceiptEmail },
) {
  return {
    capabilities() {
      return { emailConfigured: emailGateway.isConfigured() }
    },

    async send(actor: ReceiptDeliveryActor, body: Record<string, unknown>, proofFile?: Express.Multer.File) {
      const receiptKind = parseKind(body.receiptKind ?? body.receipt_kind)
      const receiptId = parseReceiptId(receiptKind, body.receiptId ?? body.receipt_id)
      const deliveryChannel = parseChannel(body.deliveryChannel ?? body.delivery_channel ?? 'InApp')
      const messageNote = parseNote(body.note ?? body.messageNote ?? body.message_note)
      const requestKey = paymentId(body.requestKey ?? body.request_key)

      let storedProof: { storageKey: string; mimeType: 'image/png'; byteSize: number; sha256: string } | null = null
      if (proofFile) {
        const normalized = await normalizePaymentProof(proofFile)
        if (normalized.contents.length > MAX_PAYMENT_PROOF_BYTES) {
          throw new HttpError(422, 'PAYMENT_PROOF_TOO_LARGE', 'Use a smaller confirmation image (maximum 3 MB).')
        }
        const storageKey = `payment-proofs/${randomUUID()}.png`
        await storage.put(storageKey, normalized.contents)
        storedProof = {
          storageKey,
          mimeType: normalized.mimeType,
          byteSize: normalized.contents.length,
          sha256: normalized.sha256,
        }
      }

      let deliveryId = ''
      let target: TargetReceiptInfo
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const staff = await resolveStaffActor(connection, actor, receiptKind)

        const [retryRows] = await connection.execute<RowDataPacket[]>(
          `${DELIVERY_SELECT} WHERE d.sent_by_account_id = ? AND d.request_key = ? LIMIT 1`,
          [staff.accountId, requestKey],
        )
        if (retryRows[0]) {
          if (storedProof) await storage.remove(storedProof.storageKey).catch(() => undefined)
          await connection.commit()
          return mapDeliveryRow(retryRows[0])
        }

        target = await loadTargetReceipt(connection, receiptKind, receiptId)
        const targetCol = KIND_COLUMN[receiptKind]

        const [inserted] = await connection.execute<RowDataPacket[]>(
          `INSERT INTO payment_receipt_deliveries (
             receipt_kind, ${targetCol}, recipient_user_id, sent_by_user_id, sent_by_account_id,
             delivery_channel, email_status, message_note,
             proof_storage_key, proof_mime_type, proof_byte_size, proof_sha256, request_key
           ) VALUES (?, ?, ?, ?, ?, ?, 'NotRequested', ?, ?, ?, ?, ?, ?)
           RETURNING delivery_id`,
          [
            receiptKind,
            target.receiptId,
            target.recipientUserId,
            staff.userId,
            staff.accountId,
            deliveryChannel,
            messageNote,
            storedProof?.storageKey ?? null,
            storedProof?.mimeType ?? null,
            storedProof?.byteSize ?? null,
            storedProof?.sha256 ?? null,
            requestKey,
          ],
        )
        deliveryId = String((inserted as unknown as { rows?: RowDataPacket[] }).rows?.[0]?.delivery_id ?? inserted[0]?.delivery_id)

        if (receiptKind === 'PrintingRefund') {
          await connection.execute(
            `INSERT INTO print_payment_refund_events (refund_id, actor_account_id, event_type, details)
             VALUES (?, ?, 'ReceiptSent', ?::jsonb)`,
            [target.receiptId, staff.accountId, JSON.stringify({ deliveryId, deliveryChannel })],
          )
        }

        const actionPath =
          receiptKind === 'Printing' || receiptKind === 'PrintingRefund'
            ? rolePath(target.recipientRole, 'printing') ?? '/student/printing'
            : target.recipientRole === 'Faculty'
              ? '/faculty/transactions'
              : '/student/transactions'
        const label = receiptKind === 'PrintingRefund' ? 'Printing refund proof receipt' : 'Official payment proof receipt'
        const refPart = target.gcashReference ? ` (GCash Ref. ${target.gcashReference})` : ''
        const notePart = messageNote ? ` Note: ${messageNote}` : ''

        await insertUserNotice(connection, {
          userId: target.recipientUserId,
          title: `${label} ready`,
          body: `Record ${target.recordNumber}: PHP ${target.amountPhp.toFixed(2)} via ${target.paymentMethod}${refPart}.${notePart}`,
          triggerType: receiptKind === 'Fine' ? 'Fine' : 'Printing Update',
          sourceType: receiptKind === 'Fine' ? 'Fine Receipt' : 'Printing Receipt',
          sourceId: target.notificationSourceId,
          actionPath,
          priority: 'Important',
          dedupeKey: `receipt-delivery:${deliveryId}`,
        })

        await connection.commit()
      } catch (error) {
        await connection.rollback()
        if (storedProof) await storage.remove(storedProof.storageKey).catch(() => undefined)
        throw error
      } finally {
        connection.release()
      }

      // Send optional institutional email outside transaction so email failures NEVER roll back in-app delivery.
      if (deliveryChannel === 'Email' || deliveryChannel === 'Both') {
        let emailResult: { sent: boolean; errorCode: string | null } = { sent: false, errorCode: 'RECIPIENT_EMAIL_MISSING' }
        if (target.recipientEmail) {
          const attachments: SchoolEmailAttachment[] = []
          try {
            const pdfBuffer = await target.buildPdf()
            if (pdfBuffer) {
              const safeFilename = `${target.recordNumber.replace(/[^A-Za-z0-9_-]/g, '-')}.pdf`
              attachments.push({ filename: safeFilename, content: pdfBuffer, contentType: 'application/pdf' })
            }
          } catch {
            // Fall back gracefully to plain-text receipt details without failing delivery.
          }
          const subject = `${SYSTEM_SHORT_NAME} ${receiptKind === 'PrintingRefund' ? 'Refund Proof Receipt' : 'Payment Proof Receipt'} (${target.recordNumber})`
          const lines = [
            `Hello ${target.recipientName},`,
            '',
            `Your official library ${receiptKind === 'PrintingRefund' ? 'refund' : 'payment'} proof receipt is ready:`,
            `Record number: ${target.recordNumber}`,
            `Item: ${target.description}`,
            `Amount: PHP ${target.amountPhp.toFixed(2)}`,
            `Method: ${target.paymentMethod}${target.gcashReference ? ` (GCash Ref. ${target.gcashReference})` : ''}`,
            ...(messageNote ? [`Library note: ${messageNote}`] : []),
            '',
            'You can also view this proof receipt and download the official PDF inside your STI Library portal.',
          ]
          emailResult = await emailGateway.sendReceiptEmail(target.recipientEmail, subject, lines.join('\n'), attachments)
        }
        await database.execute(
          `UPDATE payment_receipt_deliveries SET email_status = ?, email_error_code = ? WHERE delivery_id = ?`,
          [emailResult.sent ? 'Sent' : 'Failed', emailResult.errorCode, deliveryId],
        )
      }

      const [finalRows] = await database.execute<RowDataPacket[]>(`${DELIVERY_SELECT} WHERE d.delivery_id = ? LIMIT 1`, [deliveryId])
      return mapDeliveryRow(finalRows[0])
    },

    async listForReceipt(actor: ReceiptDeliveryActor, query: Record<string, unknown>) {
      const receiptKind = parseKind(query.receiptKind ?? query.receipt_kind)
      const receiptId = parseReceiptId(receiptKind, query.receiptId ?? query.receipt_id)
      await resolveStaffActor(database, actor, receiptKind)
      const targetCol = KIND_COLUMN[receiptKind]
      const [rows] = await database.execute<RowDataPacket[]>(
        `${DELIVERY_SELECT} WHERE d.receipt_kind = ? AND d.${targetCol} = ? ORDER BY d.sent_at DESC`,
        [receiptKind, receiptId],
      )
      return rows.map(mapDeliveryRow)
    },

    async listForBorrower(actor: ReceiptDeliveryActor) {
      const borrower = await resolveBorrowerActor(database, actor)
      const [rows] = await database.execute<RowDataPacket[]>(
        `${DELIVERY_SELECT} WHERE d.recipient_user_id = ? ORDER BY d.sent_at DESC LIMIT 100`,
        [borrower.userId],
      )
      return rows.map(mapDeliveryRow)
    },

    async readProofImage(actor: ReceiptDeliveryActor, deliveryIdValue: unknown, scope: 'borrower' | 'staff'): Promise<Buffer> {
      const deliveryId = parseDeliveryId(deliveryIdValue)
      const [rows] = await database.execute<RowDataPacket[]>(
        `SELECT delivery_id, receipt_kind, recipient_user_id, proof_storage_key FROM payment_receipt_deliveries WHERE delivery_id = ? LIMIT 1`,
        [deliveryId],
      )
      const row = rows[0]
      if (!row) throw new HttpError(404, 'RECEIPT_DELIVERY_NOT_FOUND', 'The proof receipt delivery was not found.')

      if (scope === 'borrower') {
        const borrower = await resolveBorrowerActor(database, actor)
        if (Number(row.recipient_user_id) !== borrower.userId) {
          throw new HttpError(404, 'RECEIPT_DELIVERY_NOT_FOUND', 'The proof receipt delivery was not found.')
        }
      } else {
        await resolveStaffActor(database, actor, String(row.receipt_kind) as ReceiptDeliveryKind)
      }

      if (!row.proof_storage_key) {
        throw new HttpError(404, 'PAYMENT_PROOF_NOT_FOUND', 'No confirmation image is attached to this receipt delivery.')
      }
      return storage.read(String(row.proof_storage_key))
    },
  }
}

export const receiptDeliveryService = createReceiptDeliveryService()
