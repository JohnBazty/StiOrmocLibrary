import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { PGlite } from '@electric-sql/pglite'
import { toPgPlaceholders } from '../../config/sql.js'
import type { ProofStorage } from '../printing/payment-proof.storage.ts'
import { createGcashAvailability } from './gcash-availability.ts'
import { createGcashRecordsService } from './gcash-records.service.ts'

const migrationPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../database/supabase/092_gcash_payment_records.sql',
)

function receiptFile(): Express.Multer.File {
  const canvas = createCanvas(8, 8)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, 8, 8)
  ctx.fillStyle = '#0b5ea2'
  ctx.fillRect(1, 1, 6, 6)
  const buffer = canvas.toBuffer('image/png')
  return { originalname: 'gcash-receipt.png', mimetype: 'image/png', buffer, size: buffer.length } as Express.Multer.File
}

function pglitePool(pg: PGlite) {
  const exec = async (sql: string, args: unknown[] = []) => {
    const res = await pg.query(toPgPlaceholders(sql), args)
    if (/^\s*(INSERT|UPDATE|DELETE|REPLACE)/i.test(sql)) {
      return [{ insertId: 0, affectedRows: res.affectedRows ?? 0, rowCount: res.affectedRows ?? 0, rows: res.rows }, res]
    }
    return [res.rows, res]
  }
  const conn = {
    execute: exec,
    async beginTransaction() { await pg.exec('BEGIN') },
    async commit() { await pg.exec('COMMIT') },
    async rollback() { await pg.exec('ROLLBACK') },
    release() {},
  }
  return { execute: exec, async getConnection() { return conn } } as never
}

async function createFixture() {
  const pg = new PGlite()
  const files = new Map<string, Buffer>()
  const storage: ProofStorage = {
    async put(key, contents) { files.set(key, contents) },
    async read(key) {
      const data = files.get(key)
      if (!data) throw new Error('not found')
      return data
    },
    async remove(key) { files.delete(key) },
  }

  await pg.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;

    CREATE TABLE users (
      user_id BIGINT PRIMARY KEY,
      full_name VARCHAR(150) NOT NULL,
      school_id VARCHAR(30) NOT NULL,
      account_status TEXT NOT NULL DEFAULT 'Active'
    );
    CREATE TABLE accounts (
      account_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      school_id VARCHAR(30) NOT NULL,
      role TEXT NOT NULL,
      account_status TEXT NOT NULL DEFAULT 'Active'
    );
    CREATE TABLE borrow_transactions (
      transaction_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      transaction_status TEXT NOT NULL,
      lost_confirmed_at TIMESTAMPTZ
    );
    CREATE TABLE print_requests (
      request_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      file_name VARCHAR(255) NOT NULL DEFAULT 'thesis.pdf',
      page_count INTEGER NOT NULL DEFAULT 10,
      number_of_copies INTEGER NOT NULL DEFAULT 1,
      total_sheets INTEGER NOT NULL DEFAULT 10,
      print_type TEXT NOT NULL DEFAULT 'Monochrome',
      paper_size TEXT NOT NULL DEFAULT 'A4',
      calculated_cost NUMERIC(10,2) NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'Unpaid',
      paid_at TIMESTAMPTZ,
      job_status TEXT NOT NULL DEFAULT 'Pending',
      pricing_review_state TEXT NOT NULL DEFAULT 'Ready',
      row_version INTEGER NOT NULL DEFAULT 1,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE fines (
      fine_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      transaction_id BIGINT REFERENCES borrow_transactions(transaction_id),
      fine_type TEXT NOT NULL DEFAULT 'Overdue',
      fine_amount NUMERIC(10,2) NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'Unpaid',
      paid_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE fine_adjustments (
      fine_adjustment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      fine_id BIGINT NOT NULL REFERENCES fines(fine_id),
      adjustment_type TEXT NOT NULL DEFAULT 'Waiver',
      amount_adjusted NUMERIC(10,2) NOT NULL
    );
    CREATE TABLE print_cash_payments (
      print_cash_payment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      request_id BIGINT NOT NULL REFERENCES print_requests(request_id),
      amount_paid NUMERIC(10,2) NOT NULL
    );
    CREATE TABLE lost_book_reports (
      lost_book_report_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      replacement_charge NUMERIC(10,2) NOT NULL,
      report_status TEXT NOT NULL DEFAULT 'Confirmed',
      payment_status TEXT NOT NULL DEFAULT 'Unpaid',
      paid_at TIMESTAMPTZ,
      payment_recorded_by_user_id BIGINT REFERENCES users(user_id),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE library_service_charges (
      charge_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      description TEXT NOT NULL,
      amount_assessed NUMERIC(10,2) NOT NULL,
      charge_status TEXT NOT NULL DEFAULT 'Active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE online_payment_attempts (
      payment_id UUID PRIMARY KEY DEFAULT gen_random_uuid()
    );
    CREATE TABLE gcash_payment_settings (
      singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      version BIGINT NOT NULL DEFAULT 1,
      updated_by_user_id BIGINT REFERENCES users(user_id),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE gcash_payment_setting_events (
      event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      enabled BOOLEAN NOT NULL,
      version BIGINT NOT NULL UNIQUE,
      reason TEXT NOT NULL,
      actor_user_id BIGINT NOT NULL REFERENCES users(user_id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    INSERT INTO gcash_payment_settings(singleton) VALUES (TRUE);

    CREATE TABLE print_payment_receipts (
      print_receipt_id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      print_cash_payment_id BIGINT,
      request_id BIGINT NOT NULL REFERENCES print_requests(request_id),
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      receipt_number VARCHAR(32) NOT NULL UNIQUE,
      verification_code VARCHAR(16) NOT NULL UNIQUE,
      receipt_status TEXT NOT NULL DEFAULT 'Issued',
      student_name_snapshot VARCHAR(150) NOT NULL,
      school_id_snapshot VARCHAR(30) NOT NULL,
      file_name_snapshot VARCHAR(255) NOT NULL,
      page_count_snapshot INTEGER NOT NULL,
      copies_snapshot INTEGER NOT NULL,
      total_sheets_snapshot INTEGER NOT NULL,
      print_type_snapshot TEXT NOT NULL,
      paper_size_snapshot TEXT NOT NULL,
      amount_received NUMERIC(10,2) NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      received_by_user_id BIGINT,
      received_by_name_snapshot VARCHAR(150) NOT NULL,
      received_at TIMESTAMP NOT NULL DEFAULT NOW(),
      balance_before NUMERIC(10,2),
      balance_after NUMERIC(10,2),
      reversed_by_user_id BIGINT,
      reversed_at TIMESTAMP,
      reversal_reason VARCHAR(255),
      online_payment_attempt_id UUID UNIQUE REFERENCES online_payment_attempts(payment_id),
      confirmation_source TEXT NOT NULL DEFAULT 'Staff',
      transaction_fee_centavos BIGINT NOT NULL DEFAULT 0 CHECK (transaction_fee_centavos >= 0),
      CONSTRAINT print_payment_source CHECK (
        (confirmation_source='Legacy' AND print_cash_payment_id IS NOT NULL AND online_payment_attempt_id IS NULL AND transaction_fee_centavos=0)
        OR (confirmation_source='Staff' AND print_cash_payment_id IS NOT NULL AND online_payment_attempt_id IS NULL
            AND received_by_user_id IS NOT NULL AND payment_method='Cash' AND transaction_fee_centavos=0)
        OR (confirmation_source='Xendit' AND print_cash_payment_id IS NULL AND online_payment_attempt_id IS NOT NULL
            AND received_by_user_id IS NULL AND payment_method<>'Cash')
      )
    );

    CREATE TABLE fine_payment_receipts (
      fine_payment_receipt_id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      receipt_number VARCHAR(32) UNIQUE,
      request_key VARCHAR(64) NOT NULL UNIQUE,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      amount_received NUMERIC(10,2) NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      received_by_user_id BIGINT,
      received_at TIMESTAMP NOT NULL DEFAULT NOW(),
      receipt_status TEXT NOT NULL DEFAULT 'Issued',
      reversed_by_user_id BIGINT,
      reversed_at TIMESTAMP,
      reversal_reason VARCHAR(500),
      online_payment_attempt_id UUID UNIQUE REFERENCES online_payment_attempts(payment_id),
      confirmation_source TEXT NOT NULL DEFAULT 'Staff',
      transaction_fee_centavos BIGINT NOT NULL DEFAULT 0 CHECK (transaction_fee_centavos >= 0),
      CONSTRAINT fine_payment_source CHECK (
        (confirmation_source='Legacy' AND online_payment_attempt_id IS NULL AND transaction_fee_centavos=0)
        OR (confirmation_source='Staff' AND online_payment_attempt_id IS NULL AND received_by_user_id IS NOT NULL
            AND payment_method='Cash' AND transaction_fee_centavos=0)
        OR (confirmation_source='Xendit' AND online_payment_attempt_id IS NOT NULL
            AND received_by_user_id IS NULL AND payment_method<>'Cash')
      )
    );

    CREATE TABLE fine_payment_allocations (
      fine_payment_allocation_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      fine_payment_receipt_id BIGINT NOT NULL REFERENCES fine_payment_receipts(fine_payment_receipt_id),
      fine_id BIGINT REFERENCES fines(fine_id),
      lost_book_report_id BIGINT REFERENCES lost_book_reports(lost_book_report_id),
      amount_allocated NUMERIC(10,2) NOT NULL,
      balance_before NUMERIC(10,2) NOT NULL,
      balance_after NUMERIC(10,2) NOT NULL
    );

    CREATE TABLE library_service_cash_payments (
      service_payment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      charge_id BIGINT NOT NULL REFERENCES library_service_charges(charge_id),
      amount_paid NUMERIC(10,2) NOT NULL CHECK (amount_paid > 0),
      request_key UUID NOT NULL,
      received_by_user_id BIGINT NOT NULL REFERENCES users(user_id),
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      receipt_number VARCHAR(32) NOT NULL UNIQUE,
      verification_code VARCHAR(16) NOT NULL UNIQUE,
      student_name_snapshot VARCHAR(150) NOT NULL,
      school_id_snapshot VARCHAR(30) NOT NULL,
      description_snapshot TEXT NOT NULL,
      received_by_name_snapshot VARCHAR(150) NOT NULL,
      balance_before NUMERIC(10,2) NOT NULL,
      balance_after NUMERIC(10,2) NOT NULL,
      receipt_status TEXT NOT NULL DEFAULT 'Issued' CHECK (receipt_status IN ('Issued','Reversed')),
      reversed_by_user_id BIGINT REFERENCES users(user_id),
      reversed_at TIMESTAMPTZ,
      reversal_reason TEXT,
      UNIQUE (charge_id, request_key)
    );

    CREATE TABLE clearance_statuses (
      clearance_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id BIGINT NOT NULL UNIQUE REFERENCES users(user_id),
      clearance_status TEXT NOT NULL DEFAULT 'Blocked',
      active_loan_count INTEGER NOT NULL DEFAULT 0,
      overdue_loan_count INTEGER NOT NULL DEFAULT 0,
      unpaid_fine_balance NUMERIC(10,2) NOT NULL DEFAULT 0,
      unpaid_replacement_balance NUMERIC(10,2) NOT NULL DEFAULT 0,
      blocking_reason TEXT,
      last_evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE notifications (
      notification_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      message_title TEXT NOT NULL,
      message_body TEXT NOT NULL,
      trigger_type TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id BIGINT NOT NULL,
      action_path TEXT,
      priority TEXT NOT NULL DEFAULT 'Normal',
      dedupe_key TEXT NOT NULL,
      scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      delivered_at TIMESTAMPTZ,
      UNIQUE (user_id, dedupe_key)
    );

    INSERT INTO users VALUES
      (1, 'Juan Dela Cruz', '02000111111', 'Active'),
      (2, 'Head Librarian', 'LIB-001', 'Active'),
      (3, 'Print Staff', 'STAFF-001', 'Active'),
      (4, 'Other Student', '02000222222', 'Active');
    INSERT INTO accounts VALUES
      (10, 1, '02000111111', 'Student', 'Active'),
      (20, 2, 'LIB-001', 'Librarian', 'Active'),
      (30, 3, 'STAFF-001', 'Staff', 'Active'),
      (40, 4, '02000222222', 'Student', 'Active');

    INSERT INTO borrow_transactions VALUES
      (501, 1, 'Returned', NULL),
      (502, 1, 'Overdue', NULL);

    INSERT INTO print_requests (request_id, user_id, file_name, calculated_cost) VALUES (101, 1, 'capstone.pdf', 35.00);
    INSERT INTO fines (fine_id, user_id, transaction_id, fine_type, fine_amount, payment_status) VALUES
      (201, 1, 501, 'Overdue', 40.00, 'Unpaid'),
      (202, 1, 502, 'Overdue', 15.00, 'Accruing');
    INSERT INTO lost_book_reports (lost_book_report_id, user_id, replacement_charge) VALUES (301, 1, 450.00);
    INSERT INTO library_service_charges (user_id, description, amount_assessed) VALUES (1, 'Lamination', 20.00);
  `)

  const sql = await readFile(migrationPath, 'utf8')
  await pg.exec(sql)

  const pool = pglitePool(pg)
  const availability = createGcashAvailability(pool, storage)
  const clearanceRefreshedFor: number[] = []
  const { recomputeFineStatus } = await import('../fines/fines.service.ts')
  const service = createGcashRecordsService(pool, availability, storage, {
    recomputeFineStatus,
    async refreshClearance(_q, userId) {
      clearanceRefreshedFor.push(userId)
    },
  })
  return { pg, pool, files, service, clearanceRefreshedFor }
}

test('GCash options blocks accruing fines and allows payable printing bills', async () => {
  const { pg, service } = await createFixture()
  try {
    const accruing = await service.options({ accountId: 10, role: 'Student' }, { kind: 'Fine', targetId: '202' })
    assert.equal(accruing.paymentAllowed, false)
    assert.match(String(accruing.blockedReason), /return/i)

    const printable = await service.options({ accountId: 10, role: 'Student' }, { kind: 'Printing', targetId: '101' })
    assert.equal(printable.paymentAllowed, true)
    assert.equal(printable.remainingCentavos, 3500)
    assert.equal(printable.feeCentavos, 0)
    assert.equal(printable.receiver.accountName, 'STI College Ormoc Library')
  } finally {
    await pg.close()
  }
})

test('Full GCash lifecycle: submit, idempotent retry, cancel, resubmit, staff verify printing, reject+resubmit fine, verify lost book & service charge', async () => {
  const { pg, service } = await createFixture()
  try {
    const student = { accountId: 10, role: 'Student' }
    const otherStudent = { accountId: 40, role: 'Student' }
    const staff = { accountId: 30, role: 'Staff' }
    const librarian = { accountId: 20, role: 'Librarian' }

    // 1. Submit Printing GCash payment + idempotent retry
    const reqKey1 = randomUUID()
    const sub1 = await service.submit(
      student,
      { kind: 'Printing', targetId: '101', gcashReference: '0012345678901', senderMobile: '09171234567', requestKey: reqKey1 },
      receiptFile(),
    )
    assert.equal(sub1.reviewStatus, 'Pending')
    assert.equal(sub1.amountPhp, 35)
    assert.equal(sub1.gcashReference, '0012345678901')

    const retry1 = await service.submit(
      student,
      { kind: 'Printing', targetId: '101', gcashReference: '0012345678901', senderMobile: '09171234567', requestKey: reqKey1 },
      receiptFile(),
    )
    assert.equal(retry1.submissionId, sub1.submissionId)

    // Other student cannot read submission or receipt image
    await assert.rejects(service.readSubmission(otherStudent, sub1.submissionId), { status: 404 })
    await assert.rejects(service.readReceiptImage(otherStudent, sub1.submissionId, 'borrower'), { status: 404 })

    // Duplicate reference on Fine is blocked
    await assert.rejects(
      service.submit(
        student,
        { kind: 'Fine', targetId: '201', gcashReference: '0012345678901', requestKey: randomUUID() },
        receiptFile(),
      ),
      { code: 'GCASH_REFERENCE_DUPLICATE' },
    )

    // Cancel and resubmit with same reference
    const cancelled = await service.cancelSubmission(student, sub1.submissionId)
    assert.equal(cancelled.reviewStatus, 'Cancelled')

    const sub2 = await service.submit(
      student,
      { kind: 'Printing', targetId: '101', gcashReference: '0012345678901', requestKey: randomUUID() },
      receiptFile(),
    )
    assert.equal(sub2.reviewStatus, 'Pending')

    // Staff verifies Printing submission -> issues print_payment_receipts + Paid
    const verifiedPrint = await service.verifySubmission(staff, sub2.submissionId, { note: 'Verified in GCash app' })
    assert.equal(verifiedPrint.reviewStatus, 'Verified')
    assert.ok(verifiedPrint.receiptNumber)

    const printRow = await pg.query<{ payment_status: string }>('SELECT payment_status FROM print_requests WHERE request_id = 101')
    assert.equal(printRow.rows[0].payment_status, 'Paid')
    const printReceipt = await pg.query<{ payment_method: string; gcash_reference: string; transaction_fee_centavos: string }>(
      'SELECT payment_method, gcash_reference, transaction_fee_centavos FROM print_payment_receipts WHERE gcash_submission_id = $1',
      [sub2.submissionId],
    )
    assert.equal(printReceipt.rows[0].payment_method, 'GCash')
    assert.equal(printReceipt.rows[0].gcash_reference, '0012345678901')
    assert.equal(Number(printReceipt.rows[0].transaction_fee_centavos), 0)

    // 2. Fine submission: Staff blocked (403), Librarian rejects then verifies resubmission
    const fineSub = await service.submit(
      student,
      { kind: 'Fine', targetId: '201', gcashReference: '1112223334445', requestKey: randomUUID() },
      receiptFile(),
    )
    await assert.rejects(service.verifySubmission(staff, fineSub.submissionId, {}), { code: 'STAFF_PRINTING_PAYMENTS_ONLY' })
    await assert.rejects(service.rejectSubmission(staff, fineSub.submissionId, { reason: 'Blurry receipt screenshot' }), { code: 'STAFF_PRINTING_PAYMENTS_ONLY' })
    await assert.rejects(service.readReceiptImage(staff, fineSub.submissionId, 'staff'), { code: 'STAFF_PRINTING_PAYMENTS_ONLY' })

    // Short reject reason fails
    await assert.rejects(service.rejectSubmission(librarian, fineSub.submissionId, { reason: 'too short' }), { status: 422 })
    const rejected = await service.rejectSubmission(librarian, fineSub.submissionId, { reason: 'Screenshot is cut off, please upload full receipt.' })
    assert.equal(rejected.reviewStatus, 'Rejected')

    // Resubmit and Librarian verifies Fine
    const fineSub2 = await service.submit(
      student,
      { kind: 'Fine', targetId: '201', gcashReference: '1112223334445', requestKey: randomUUID() },
      receiptFile(),
    )
    const verifiedFine = await service.verifySubmission(librarian, fineSub2.submissionId, {})
    assert.equal(verifiedFine.reviewStatus, 'Verified')
    const fineRow = await pg.query<{ payment_status: string }>('SELECT payment_status FROM fines WHERE fine_id = 201')
    assert.equal(fineRow.rows[0].payment_status, 'Paid')

    // 3. LostBook + Service Charge verified by Librarian
    const lossSub = await service.submit(
      student,
      { kind: 'LostBook', targetId: '301', gcashReference: '2223334445556', requestKey: randomUUID() },
      receiptFile(),
    )
    const verifiedLoss = await service.verifySubmission(librarian, lossSub.submissionId, {})
    assert.equal(verifiedLoss.reviewStatus, 'Verified')
    const lossRow = await pg.query<{ payment_status: string }>('SELECT payment_status FROM lost_book_reports WHERE lost_book_report_id = 301')
    assert.equal(lossRow.rows[0].payment_status, 'Paid')

    const otherSub = await service.submit(
      student,
      { kind: 'Other', targetId: '1', gcashReference: '3334445556667', requestKey: randomUUID() },
      receiptFile(),
    )
    const verifiedOther = await service.verifySubmission(librarian, otherSub.submissionId, {})
    assert.equal(verifiedOther.reviewStatus, 'Verified')
    const otherReceipt = await pg.query<{ payment_method: string; gcash_reference: string }>(
      'SELECT payment_method, gcash_reference FROM library_service_cash_payments WHERE gcash_submission_id = $1',
      [otherSub.submissionId],
    )
    assert.equal(otherReceipt.rows[0].payment_method, 'GCash')
    assert.equal(otherReceipt.rows[0].gcash_reference, '3334445556667')

    // 4. Admin queue enforces Staff = Printing only
    await assert.rejects(service.listAdminQueue(staff, { kind: 'Fine' }), { code: 'STAFF_PRINTING_PAYMENTS_ONLY' })
    const staffQueue = await service.listAdminQueue(staff, {})
    assert.ok(staffQueue.items.length >= 1)
    assert.ok(staffQueue.items.every(item => item.kind === 'Printing'))

    const libQueue = await service.listAdminQueue(librarian, { status: 'Verified' })
    assert.equal(libQueue.items.length, 4)

    // 5. Notifications were inserted for payer
    const notices = await pg.query<{ count: string }>('SELECT count(*)::text AS count FROM notifications WHERE user_id = 1')
    assert.ok(Number(notices.rows[0].count) >= 4)
  } finally {
    await pg.close()
  }
})
