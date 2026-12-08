import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { PGlite } from '@electric-sql/pglite'
import { toPgPlaceholders } from '../../config/sql.js'
import type { ProofStorage } from './payment-proof.storage.ts'
import { createPrintingRefundsService, maskPhMobile } from './printing-refunds.service.ts'
import { PrintingRepository } from './printing.repository.ts'
import { createPrintingService } from './printing.service.ts'

const migration092 = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../database/supabase/092_gcash_payment_records.sql',
)
const migration093 = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../database/supabase/093_printing_refunds_receipt_delivery_and_lost_book_rules.sql',
)

function proofFile(): Express.Multer.File {
  const canvas = createCanvas(12, 12)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, 12, 12)
  ctx.fillStyle = '#0b5ea2'
  ctx.fillRect(2, 2, 8, 8)
  const buffer = canvas.toBuffer('image/png')
  return { originalname: 'refund-proof.png', mimetype: 'image/png', buffer, size: buffer.length } as Express.Multer.File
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
    SET TIME ZONE 'Asia/Manila';
    CREATE ROLE anon;
    CREATE ROLE authenticated;

    CREATE TABLE users (
      user_id BIGINT PRIMARY KEY,
      full_name VARCHAR(150) NOT NULL,
      school_id VARCHAR(30) NOT NULL,
      user_role TEXT NOT NULL DEFAULT 'Student',
      account_status TEXT NOT NULL DEFAULT 'Active'
    );
    CREATE TABLE accounts (
      account_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      school_id VARCHAR(30) NOT NULL,
      role TEXT NOT NULL,
      account_status TEXT NOT NULL DEFAULT 'Active'
    );
    CREATE TABLE library_operating_schedule (
      day_of_week INTEGER PRIMARY KEY,
      is_open BOOLEAN NOT NULL DEFAULT TRUE,
      opens_at TIME NOT NULL DEFAULT '00:00',
      closes_at TIME NOT NULL DEFAULT '23:59'
    );
    CREATE TABLE library_closed_days (
      closed_date DATE PRIMARY KEY,
      reason TEXT
    );
    CREATE TABLE attendance_operation_settings (
      settings_id INTEGER PRIMARY KEY,
      service_purposes TEXT[] NOT NULL DEFAULT ARRAY['Printing'],
      preclosing_minutes INTEGER,
      configured BOOLEAN NOT NULL DEFAULT FALSE,
      row_version INTEGER NOT NULL DEFAULT 1
    );
    INSERT INTO attendance_operation_settings VALUES (1, ARRAY['Printing'], 1, TRUE, 1);
    CREATE TABLE library_profile_settings (
      settings_id INTEGER PRIMARY KEY,
      seat_capacity INTEGER NOT NULL DEFAULT 80
    );
    INSERT INTO library_profile_settings VALUES (1, 80);
    CREATE TABLE library_operational_events (
      event_id BIGINT PRIMARY KEY,
      lifecycle_status TEXT NOT NULL DEFAULT 'Active',
      starts_at TIMESTAMPTZ NOT NULL,
      ends_at TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE attendance_logs (
      log_id BIGINT PRIMARY KEY,
      seat_visit BOOLEAN,
      reason_for_visit TEXT,
      time_out TIME
    );
    CREATE TABLE printing_service_settings (
      settings_id INTEGER PRIMARY KEY,
      accepting_requests INTEGER NOT NULL DEFAULT 1,
      unavailable_reason TEXT,
      updated_by_user_id BIGINT,
      updated_at TIMESTAMPTZ
    );
    INSERT INTO printing_service_settings VALUES (1, 1, NULL, NULL, NOW());
    CREATE TABLE print_requests (
      request_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      file_name VARCHAR(255) NOT NULL DEFAULT 'thesis.pdf',
      file_path TEXT NOT NULL DEFAULT 'printing/thesis.pdf',
      service_kind TEXT NOT NULL DEFAULT 'Print',
      output_mode TEXT NOT NULL DEFAULT 'Single',
      page_count INTEGER NOT NULL DEFAULT 5,
      number_of_copies INTEGER NOT NULL DEFAULT 1,
      total_sheets INTEGER NOT NULL DEFAULT 5,
      print_type TEXT NOT NULL DEFAULT 'Monochrome',
      paper_size TEXT NOT NULL DEFAULT 'A4',
      calculated_cost NUMERIC(10,2) NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'Paid',
      job_status TEXT NOT NULL DEFAULT 'Pending',
      pricing_review_state TEXT NOT NULL DEFAULT 'Ready',
      pricing_snapshot JSONB,
      page_findings JSONB,
      paper_brand_snapshot TEXT,
      documents_expired_at TIMESTAMPTZ,
      document_retention_hold BOOLEAN NOT NULL DEFAULT FALSE,
      printer_id INTEGER,
      processed_by_user_id BIGINT,
      started_at TIMESTAMPTZ,
      ready_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      cancelled_at TIMESTAMPTZ,
      cancelled_reason TEXT,
      row_version INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE print_status_history (
      history_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      request_id BIGINT NOT NULL REFERENCES print_requests(request_id),
      from_status TEXT,
      to_status TEXT NOT NULL,
      changed_by_user_id BIGINT NOT NULL REFERENCES users(user_id),
      reason TEXT,
      changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE print_cash_payments (
      print_cash_payment_id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      request_id BIGINT NOT NULL REFERENCES print_requests(request_id),
      amount_paid NUMERIC(10,2) NOT NULL,
      received_by_user_id BIGINT REFERENCES users(user_id),
      received_at TIMESTAMP NOT NULL DEFAULT NOW(),
      notes TEXT,
      request_key UUID
    );
    CREATE TABLE print_payment_proofs (
      proof_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      request_id BIGINT NOT NULL REFERENCES print_requests(request_id),
      payment_id UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE print_deferred_approvals (
      request_id BIGINT PRIMARY KEY REFERENCES print_requests(request_id),
      version INTEGER NOT NULL DEFAULT 1,
      reason TEXT,
      agreed_payment_date DATE,
      approved_at TIMESTAMPTZ,
      acknowledged_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ,
      assessed_amount NUMERIC(10,2),
      pricing_snapshot JSONB
    );
    CREATE TABLE fines (
      fine_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      fine_amount NUMERIC(10,2) NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'Unpaid'
    );
    CREATE TABLE lost_book_reports (
      lost_book_report_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      replacement_charge NUMERIC(10,2) NOT NULL,
      report_status TEXT NOT NULL DEFAULT 'Confirmed',
      payment_status TEXT NOT NULL DEFAULT 'Unpaid'
    );
    CREATE TABLE library_service_charges (
      charge_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      description TEXT NOT NULL,
      amount_assessed NUMERIC(10,2) NOT NULL
    );
    CREATE TABLE gcash_payment_settings (
      singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      version BIGINT NOT NULL DEFAULT 1,
      updated_by_user_id BIGINT REFERENCES users(user_id),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    INSERT INTO gcash_payment_settings(singleton) VALUES (TRUE);
    CREATE TABLE print_payment_receipts (
      print_receipt_id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      print_cash_payment_id BIGINT REFERENCES print_cash_payments(print_cash_payment_id),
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
      balance_before NUMERIC(10,2) NOT NULL DEFAULT 0,
      balance_after NUMERIC(10,2) NOT NULL DEFAULT 0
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
      receipt_status TEXT NOT NULL DEFAULT 'Issued'
    );
    CREATE TABLE library_service_cash_payments (
      service_payment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      charge_id BIGINT NOT NULL REFERENCES library_service_charges(charge_id),
      amount_paid NUMERIC(10,2) NOT NULL,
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
      receipt_status TEXT NOT NULL DEFAULT 'Issued'
    );
    CREATE TABLE notifications (
      notification_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      message_title VARCHAR(255) NOT NULL,
      message_body TEXT NOT NULL,
      trigger_type TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id BIGINT NOT NULL,
      action_path VARCHAR(255),
      priority TEXT NOT NULL DEFAULT 'Normal',
      dedupe_key VARCHAR(255) NOT NULL,
      scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      delivered_at TIMESTAMPTZ,
      UNIQUE (user_id, dedupe_key)
    );
    CREATE TABLE admin_notifications (
      admin_notification_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      title VARCHAR(255),
      body TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    INSERT INTO users VALUES
      (1, 'Student One', '02000123456', 'Student', 'Active'),
      (2, 'Librarian One', 'LIB-001', 'Librarian', 'Active'),
      (3, 'Staff One', 'STAFF-001', 'Staff', 'Active');
    INSERT INTO accounts VALUES
      (10, 1, '02000123456', 'Student', 'Active'),
      (20, 2, 'LIB-001', 'Librarian', 'Active'),
      (30, 3, 'STAFF-001', 'Staff', 'Active');
    INSERT INTO print_requests (request_id, user_id, file_name, calculated_cost, payment_status, job_status) VALUES
      (101, 1, 'thesis-ch1.pdf', 25.00, 'Paid', 'Pending'),
      (102, 1, 'lab-report.pdf', 30.00, 'Paid', 'Printing'),
      (103, 1, 'slides.pdf', 15.00, 'Paid', 'Completed'),
      (104, 1, 'unpaid.pdf', 20.00, 'Unpaid', 'Pending');
    INSERT INTO print_cash_payments (print_cash_payment_id, request_id, amount_paid, received_by_user_id, received_at) VALUES
      (1, 101, 25.00, 2, NOW()),
      (2, 102, 30.00, 2, NOW()),
      (3, 103, 15.00, 2, NOW());
    INSERT INTO print_payment_receipts
      (print_receipt_id, print_cash_payment_id, request_id, user_id, receipt_number, verification_code, student_name_snapshot,
       school_id_snapshot, file_name_snapshot, page_count_snapshot, copies_snapshot, total_sheets_snapshot, print_type_snapshot,
       paper_size_snapshot, amount_received, payment_method, received_by_user_id, received_by_name_snapshot)
    VALUES
      (501, 1, 101, 1, 'PR-20261208-000001', 'VER501', 'Student One', '02000123456', 'thesis-ch1.pdf', 5, 1, 5, 'Monochrome', 'A4', 25.00, 'Cash', 2, 'Librarian One'),
      (502, 2, 102, 1, 'PR-20261208-000002', 'VER502', 'Student One', '02000123456', 'lab-report.pdf', 6, 1, 6, 'Monochrome', 'A4', 30.00, 'Cash', 2, 'Librarian One'),
      (503, 3, 103, 1, 'PR-20261208-000003', 'VER503', 'Student One', '02000123456', 'slides.pdf', 3, 1, 3, 'Monochrome', 'A4', 15.00, 'Cash', 2, 'Librarian One');
  `)
  await pg.exec(await readFile(migration092, 'utf8'))
  await pg.exec(await readFile(migration093, 'utf8'))

  const pool = pglitePool(pg)
  const repo = new PrintingRepository(pool)
  const refunds = createPrintingRefundsService(pool, storage)
  const printing = createPrintingService(pool, repo, null)
  return { pg, pool, repo, refunds, printing, files }
}

const student = { accountId: 10, schoolId: '02000123456', role: 'Student' }
const librarian = { accountId: 20, schoolId: 'LIB-001', role: 'Librarian' }
const staff = { accountId: 30, schoolId: 'STAFF-001', role: 'Staff' }

test('maskPhMobile hides middle digits for RA 10173 list views', () => {
  assert.equal(maskPhMobile('09171234567'), '09•• ••• 4567')
  assert.equal(maskPhMobile(null), null)
})

test('borrower refund workflow enforces Pending-only, holds printing start, supports GCash completion, preserves receipts, and deducts net revenue', async () => {
  const { pg, repo, refunds, printing, files } = await createFixture()
  try {
    // Borrower cannot request refund when Printing already started or Completed or Unpaid
    await assert.rejects(
      refunds.borrowerRequestRefund(student, 102, { refundMethod: 'Cash', reason: 'Want refund after printing started.', requestKey: randomUUID() }),
      { status: 409, code: 'PRINT_REFUND_ALREADY_STARTED' },
    )
    await assert.rejects(
      refunds.borrowerRequestRefund(student, 103, { refundMethod: 'Cash', reason: 'Want refund on completed job.', requestKey: randomUUID() }),
      { status: 409, code: 'PRINT_REFUND_ALREADY_STARTED' },
    )
    await assert.rejects(
      refunds.borrowerRequestRefund(student, 104, { refundMethod: 'Cash', reason: 'Want refund on unpaid print job.', requestKey: randomUUID() }),
      { status: 422, code: 'PRINT_REFUND_NO_PAID_BALANCE' },
    )

    // Borrower requests GCash refund on Pending paid request #101
    const key = randomUUID()
    const created = await refunds.borrowerRequestRefund(student, 101, {
      refundMethod: 'GCash',
      reason: 'Uploaded wrong chapter before printing started.',
      recipientGcashName: 'Student One',
      recipientGcashMobile: '09171234567',
      requestKey: key,
    })
    assert.equal(created.refundStatus, 'Requested')
    assert.equal(created.refundAmountPhp, 25)

    // Retry with same requestKey is idempotent
    const retried = await refunds.borrowerRequestRefund(student, 101, {
      refundMethod: 'GCash',
      reason: 'Uploaded wrong chapter before printing started.',
      recipientGcashName: 'Student One',
      recipientGcashMobile: '09171234567',
      requestKey: key,
    })
    assert.equal(retried.refundId, created.refundId)

    // Queue exposes open_refund_id & open_refund_status; Staff cannot start printing while refund is open!
    const queue = await repo.queue({ scope: 'active', q: '', status: '', payment: '', page: 1, limit: 25 })
    const row101 = queue.rows.find((row) => Number(row.request_id) === 101)
    assert.equal(row101?.open_refund_id, created.refundId)
    assert.equal(row101?.open_refund_status, 'Requested')

    // Temporarily open schedule so printing.updateStatus reaches the refund hold check
    await pg.exec(`INSERT INTO library_operating_schedule (day_of_week, is_open, opens_at, closes_at) VALUES (1,true,'00:00','23:59'),(2,true,'00:00','23:59'),(3,true,'00:00','23:59'),(4,true,'00:00','23:59'),(5,true,'00:00','23:59'),(6,true,'00:00','23:59'),(7,true,'00:00','23:59')`)
    await assert.rejects(
      printing.updateStatus(staff, 101, { status: 'Printing', reason: 'Start printing' }),
      { status: 409, code: 'PRINT_REFUND_HOLD' },
    )

    // Staff cannot list/approve/complete refunds
    await assert.rejects(refunds.librarianListRefunds(staff, {}), { status: 403 })
    await assert.rejects(refunds.librarianApproveRefund(staff, created.refundId, {}), { status: 403 })

    // Librarian list masks mobile number; single detail reveals full mobile
    const listed = await refunds.librarianListRefunds(librarian, { status: 'Requested' })
    assert.equal(listed.items.length, 1)
    assert.equal(listed.items[0].recipientGcashMobileMasked, '09•• ••• 4567')
    assert.equal(listed.items[0].recipientGcashMobile, undefined)
    const detail = await refunds.librarianGetRefund(librarian, created.refundId)
    assert.equal(detail.recipientGcashMobile, '09171234567')

    // Librarian approves then completes GCash refund (requires 13-digit ref + proof image)
    const approved = await refunds.librarianApproveRefund(librarian, created.refundId, { note: 'Verified not printed yet.' })
    assert.equal(approved.refundStatus, 'Approved')

    await assert.rejects(
      refunds.librarianCompleteRefund(librarian, created.refundId, { gcashRefundReference: '1234567890123' }, undefined),
      { status: 422, code: 'PAYMENT_PROOF_INVALID' },
    )

    const completed = await refunds.librarianCompleteRefund(
      librarian,
      created.refundId,
      { gcashRefundReference: '1234567890123', note: 'Sent back to student GCash.' },
      proofFile(),
    )
    assert.equal(completed.refundStatus, 'Completed')
    assert.match(String(completed.refundNumber), /^RF-\d{8}-[A-F0-9]{6}$/)
    assert.equal(files.size, 1)

    // Print request cancelled & marked Refunded; original receipt untouched!
    const reqCheck = await pg.query(`SELECT job_status, payment_status, cancelled_reason FROM print_requests WHERE request_id = 101`)
    assert.deepEqual(reqCheck.rows[0], { job_status: 'Cancelled', payment_status: 'Refunded', cancelled_reason: 'Refunded' })
    const receiptCheck = await pg.query<{ receipt_status: string }>(`SELECT receipt_status FROM print_payment_receipts WHERE print_receipt_id = 501`)
    assert.equal(receiptCheck.rows[0].receipt_status, 'Issued')

    // Revenue summary shows Gross = 70, Completed Refunds = 25, Net = 45
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const rev = await repo.revenueSummary({ period: 'daily', label: today, from: today, to: today, date: today, month: today.slice(0, 7), week: 1 })
    assert.equal(rev.gross_revenue, 70)
    assert.equal(rev.completed_refunds, 25)
    assert.equal(rev.net_revenue, 45)
    assert.equal(rev.total_revenue, 45)

    // Librarian-initiated atomic counter Cash refund on Printing job #102 succeeds; Completed job #103 blocked
    const counterRefund = await refunds.librarianInitiateRefund(librarian, 102, {
      refundMethod: 'Cash',
      reason: 'Printer paper jam ruined output.',
      completeNow: true,
      note: 'Cash returned at counter after ID check.',
      requestKey: randomUUID(),
    })
    assert.equal(counterRefund.refundStatus, 'Completed')
    assert.equal(counterRefund.refundAmountPhp, 30)

    await assert.rejects(
      refunds.librarianInitiateRefund(librarian, 103, {
        refundMethod: 'Cash',
        reason: 'Already claimed printout cannot be refunded.',
        requestKey: randomUUID(),
      }),
      { status: 409, code: 'PRINT_REFUND_COMPLETED_JOB' },
    )
  } finally {
    await pg.close()
  }
})
