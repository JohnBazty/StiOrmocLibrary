import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { toPgPlaceholders } from '../../config/sql.js'
import type { ProofStorage } from '../printing/payment-proof.storage.ts'
import { createGcashAvailability } from './gcash-availability.ts'
import { createMockGcashService, MOCK_GCASH_DEMO_ACCOUNTS } from './mock-gcash.service.ts'

const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../database/supabase',
)

const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function pglitePool(pg: PGlite) {
  const exec = async (sql: string, args: unknown[] = []) => {
    const res = await pg.query(toPgPlaceholders(sql), args)
    return [Object.assign(res.rows, { rows: res.rows, affectedRows: res.affectedRows ?? 0 })]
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
  await pg.exec(`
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
    CREATE TABLE notifications (
      notification_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      message_title VARCHAR(200) NOT NULL,
      message_body TEXT NOT NULL,
      trigger_type VARCHAR(80) NOT NULL,
      source_type VARCHAR(80) NOT NULL,
      source_id BIGINT NOT NULL,
      action_path VARCHAR(255) NOT NULL,
      priority VARCHAR(30) NOT NULL DEFAULT 'Normal',
      dedupe_key VARCHAR(200) NOT NULL,
      scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      delivered_at TIMESTAMPTZ,
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      UNIQUE (user_id, dedupe_key)
    );
    CREATE TABLE print_cash_payments (
      print_cash_payment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      request_id BIGINT NOT NULL,
      amount_paid NUMERIC(10,2) NOT NULL
    );
    CREATE TABLE print_requests (
      request_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      file_name VARCHAR(255) NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 5,
      copies INTEGER NOT NULL DEFAULT 1,
      total_sheets INTEGER NOT NULL DEFAULT 5,
      print_type TEXT NOT NULL DEFAULT 'Black & White',
      paper_size TEXT NOT NULL DEFAULT 'A4',
      calculated_cost NUMERIC(10,2) NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'Unpaid',
      job_status TEXT NOT NULL DEFAULT 'Pending',
      pricing_review_state TEXT NOT NULL DEFAULT 'Ready',
      cancelled_at TIMESTAMPTZ,
      cancelled_reason TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      row_version INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE print_status_history (
      history_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      request_id BIGINT NOT NULL REFERENCES print_requests(request_id),
      from_status TEXT,
      to_status TEXT NOT NULL,
      changed_by_user_id BIGINT REFERENCES users(user_id),
      reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE fines (
      fine_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      transaction_id BIGINT,
      fine_type TEXT NOT NULL DEFAULT 'Overdue',
      fine_amount NUMERIC(10,2) NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'Unpaid'
    );
    CREATE TABLE borrow_transactions (
      transaction_id BIGINT PRIMARY KEY,
      transaction_status TEXT NOT NULL,
      lost_confirmed_at TIMESTAMPTZ
    );
    CREATE TABLE fine_adjustments (
      adjustment_id BIGINT PRIMARY KEY,
      fine_id BIGINT NOT NULL REFERENCES fines(fine_id),
      amount_adjusted NUMERIC(10,2) NOT NULL
    );
    CREATE TABLE lost_book_reports (
      lost_book_report_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      fine_id BIGINT,
      replacement_charge NUMERIC(10,2) NOT NULL,
      report_status TEXT NOT NULL DEFAULT 'Confirmed',
      payment_status TEXT NOT NULL DEFAULT 'Unpaid',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE library_service_charges (
      charge_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      description TEXT NOT NULL,
      amount_assessed NUMERIC(10,2) NOT NULL,
      charge_status TEXT NOT NULL DEFAULT 'Active'
    );
    CREATE TABLE online_payment_attempts (
      payment_id UUID PRIMARY KEY DEFAULT gen_random_uuid()
    );
    CREATE TABLE gcash_payment_settings (
      singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
      updated_by_user_id BIGINT REFERENCES users(user_id),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
      reversed_by_user_id BIGINT,
      reversed_at TIMESTAMP,
      reversal_reason VARCHAR(255),
      online_payment_attempt_id UUID UNIQUE REFERENCES online_payment_attempts(payment_id),
      confirmation_source TEXT NOT NULL DEFAULT 'Staff',
      transaction_fee_centavos BIGINT NOT NULL DEFAULT 0 CHECK (transaction_fee_centavos >= 0)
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
      online_payment_attempt_id UUID UNIQUE REFERENCES online_payment_attempts(payment_id),
      confirmation_source TEXT NOT NULL DEFAULT 'Staff',
      transaction_fee_centavos BIGINT NOT NULL DEFAULT 0 CHECK (transaction_fee_centavos >= 0)
    );
    CREATE TABLE fine_payment_allocations (
      allocation_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      fine_payment_receipt_id BIGINT NOT NULL REFERENCES fine_payment_receipts(fine_payment_receipt_id),
      fine_id BIGINT NOT NULL REFERENCES fines(fine_id),
      amount_allocated NUMERIC(10,2) NOT NULL
    );

    CREATE TABLE library_service_cash_payments (
      service_payment_id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      charge_id BIGINT NOT NULL REFERENCES library_service_charges(charge_id),
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      receipt_number VARCHAR(32) NOT NULL UNIQUE,
      amount_received NUMERIC(10,2) NOT NULL,
      receipt_status TEXT NOT NULL DEFAULT 'Issued'
    );

    INSERT INTO users VALUES
      (1, 'Student One', '02000123456', 'Student', 'Active'),
      (2, 'Head Librarian', 'LIB-001', 'Librarian', 'Active'),
      (3, 'Desk Staff', 'STF-001', 'Staff', 'Active'),
      (4, 'Other Student', '02000999999', 'Student', 'Active');
    INSERT INTO accounts VALUES
      (10, 1, '02000123456', 'Student', 'Active'),
      (20, 2, 'LIB-001', 'Librarian', 'Active'),
      (30, 3, 'STF-001', 'Staff', 'Active'),
      (40, 4, '02000999999', 'Student', 'Active');
    INSERT INTO print_requests (request_id, user_id, file_name, calculated_cost, payment_status, job_status, pricing_review_state)
    VALUES
      (101, 1, 'thesis.pdf', 35.00, 'Unpaid', 'Pending', 'Ready'),
      (102, 1, 'handout.pdf', 25.00, 'Paid', 'Pending', 'Ready');
  `)

  await pg.exec(await readFile(path.join(migrationsDir, '092_gcash_payment_records.sql'), 'utf8'))
  await pg.exec(await readFile(path.join(migrationsDir, '093_printing_refunds_receipt_delivery_and_lost_book_rules.sql'), 'utf8'))
  await pg.exec(await readFile(path.join(migrationsDir, '094_mock_gcash_checkout_mode.sql'), 'utf8'))

  const files = new Map<string, Buffer>()
  const storage: ProofStorage = {
    async put(key, contents) { files.set(key, Buffer.from(contents)) },
    async read(key) {
      const data = files.get(key)
      if (!data) throw new Error(`missing file: ${key}`)
      return data
    },
    async remove(key) { files.delete(key) },
  }

  const deliveries: Array<Record<string, unknown>> = []
  const fakeReceiptDelivery = {
    async send(_actor: unknown, payload: Record<string, unknown>) {
      deliveries.push(payload)
      return { deliveryId: randomUUID(), ...payload }
    },
  }

  const pool = pglitePool(pg)
  const availability = createGcashAvailability(pool, storage)
  const service = createMockGcashService(pool, storage, availability, fakeReceiptDelivery as never, {
    recomputeFineStatus: (async () => ({ status: 'Paid', remaining: 0, paid: 0, adjusted: 0, assessed: 0 })) as never,
    refreshClearance: (async () => {}) as never,
  })

  return { pg, files, deliveries, service }
}

test('borrower mock pay generates PNG receipt, masks mobile, never stores PIN, retries idempotently, and sends to Admin queue', async () => {
  const { pg, files, service } = await createFixture()
  try {
    const requestKey = randomUUID()
    const secretPin = '1428'
    const paid = await service.borrowerMockPay(
      { accountId: 10, role: 'Student' },
      { kind: 'Printing', targetId: 101, mobileNumber: '+63 917-842-6315', pin: secretPin, requestKey },
    )

    assert.equal(paid.status, 'ReceiptGenerated')
    assert.equal(paid.amountPhp, 35)
    assert.equal(paid.senderMaskedMobile, '0917 ••• 6315')
    assert.match(paid.gcashReference, /^900[0-9]{10}$/)
    assert.equal(paid.submissionId, null)

    // Verify receipt PNG is stored and valid
    const png = await service.readReceiptImage({ accountId: 10, role: 'Student' }, paid.checkoutId, 'borrower')
    assert.ok(png.subarray(0, 8).equals(PNG_MAGIC))

    // Another borrower cannot read the receipt image
    await assert.rejects(
      service.readReceiptImage({ accountId: 40, role: 'Student' }, paid.checkoutId, 'borrower'),
      { status: 404 },
    )

    // Verify PIN is never persisted anywhere in mock_gcash_checkouts
    const storedRows = await pg.query('SELECT * FROM mock_gcash_checkouts')
    assert.equal(JSON.stringify(storedRows.rows).includes(secretPin), false)

    // Idempotent retry returns same checkout without storing another image
    const fileCountBeforeRetry = files.size
    const retried = await service.borrowerMockPay(
      { accountId: 10, role: 'Student' },
      { kind: 'Printing', targetId: 101, mobileNumber: '09178426315', pin: secretPin, requestKey },
    )
    assert.equal(retried.checkoutId, paid.checkoutId)
    assert.equal(retried.gcashReference, paid.gcashReference)
    assert.equal(files.size, fileCountBeforeRetry)

    // Pending lookup restores unsent checkout
    const pending = await service.findPendingBorrowerCheckout(1, 'Printing', 101)
    assert.equal(pending?.checkoutId, paid.checkoutId)

    // Send receipt to Admin creates Pending submission + staff notification
    const sent = await service.borrowerSendReceiptToAdmin({ accountId: 10, role: 'Student' }, paid.checkoutId)
    assert.equal(sent.checkout.status, 'SentToAdmin')
    assert.ok(sent.submissionId)

    // Idempotent second send returns same submissionId
    const sentAgain = await service.borrowerSendReceiptToAdmin({ accountId: 10, role: 'Student' }, paid.checkoutId)
    assert.equal(sentAgain.submissionId, sent.submissionId)

    const subs = await pg.query<{ review_status: string; gcash_reference: string }>(
      `SELECT review_status, gcash_reference FROM gcash_payment_submissions WHERE submission_id = $1`,
      [sent.submissionId],
    )
    assert.equal(subs.rows[0].review_status, 'Pending')
    assert.equal(subs.rows[0].gcash_reference, paid.gcashReference)

    // Staff & Librarian both notified for Printing
    const notices = await pg.query(`SELECT user_id FROM notifications`)
    assert.ok(notices.rows.length >= 2)
  } finally {
    await pg.close()
  }
})

test('librarian mock GCash refund completes refund, generates PNG proof, delivers receipt to borrower, and blocks Staff (403)', async () => {
  const { pg, deliveries, service } = await createFixture()
  try {
    const refundInsert = await pg.query<{ refund_id: string }>(
      `INSERT INTO print_payment_refunds (
         request_id, user_id, requested_by_account_id, initiated_by, refund_method,
         refund_amount_php, reason, recipient_gcash_name, recipient_gcash_mobile,
         refund_status, reviewed_by_user_id, reviewed_at, request_key
       ) VALUES (
         102, 1, 10, 'Borrower', 'GCash', 25.00, 'Uploaded wrong document before printing started.',
         'Student One', '09171236315', 'Approved', 2, NOW(), gen_random_uuid()
       ) RETURNING refund_id`,
    )
    const refundId = refundInsert.rows[0].refund_id

    // Staff receives 403
    await assert.rejects(
      service.librarianMockPayRefund(
        { accountId: 30, role: 'Staff' },
        refundId,
        { mobileNumber: '09178426315', pin: '1428', requestKey: randomUUID() },
      ),
      { status: 403 },
    )

    // Librarian completes refund with Mock GCash
    const reqKey = randomUUID()
    const completed = await service.librarianMockPayRefund(
      { accountId: 20, role: 'Librarian' },
      refundId,
      {
        mobileNumber: '09185394127',
        pin: '2590',
        note: 'Refunded via Mock GCash demo',
        sendReceiptToUser: true,
        deliveryChannel: 'Both',
        requestKey: reqKey,
      },
    )

    assert.equal(completed.refundId, refundId)
    assert.match(completed.refundNumber, /^RF-[0-9]{8}-[A-F0-9]{6}$/)
    assert.match(completed.gcashRefundReference, /^900[0-9]{10}$/)
    assert.equal(completed.mockCheckout.direction, 'AdminRefund')
    assert.equal(completed.mockCheckout.status, 'Settled')

    // Receipt delivery triggered with PrintingRefund
    assert.equal(deliveries.length, 1)
    assert.equal(deliveries[0].receiptKind, 'PrintingRefund')
    assert.equal(deliveries[0].receiptId, refundId)
    assert.equal(deliveries[0].deliveryChannel, 'Both')

    // Print request marked Cancelled + Refunded
    const pr = await pg.query<{ job_status: string; payment_status: string }>(
      `SELECT job_status, payment_status FROM print_requests WHERE request_id = 102`,
    )
    assert.equal(pr.rows[0].job_status, 'Cancelled')
    assert.equal(pr.rows[0].payment_status, 'Refunded')

    // Verify PIN never stored
    const allMock = await pg.query('SELECT * FROM mock_gcash_checkouts')
    assert.equal(JSON.stringify(allMock.rows).includes('2590'), false)
  } finally {
    await pg.close()
  }
})

test('preset credentials mode enforces 5 mock numbers with 5 separate PINs', async () => {
  const { pg, service } = await createFixture()
  try {
    assert.equal(MOCK_GCASH_DEMO_ACCOUNTS.length, 5)
    assert.equal(new Set(MOCK_GCASH_DEMO_ACCOUNTS.map(a => a.pin)).size, 5)

    // Wrong PIN for Account 1 rejected
    await assert.rejects(
      service.borrowerMockPay(
        { accountId: 10, role: 'Student' },
        { kind: 'Printing', targetId: 101, mobileNumber: '09178426315', pin: '2590', requestKey: randomUUID() },
      ),
      { code: 'MOCK_GCASH_CREDENTIALS_INVALID' },
    )

    // Matching number + PIN succeeds
    const preset = MOCK_GCASH_DEMO_ACCOUNTS[4]
    const ok = await service.borrowerMockPay(
      { accountId: 10, role: 'Student' },
      { kind: 'Printing', targetId: 101, mobileNumber: preset.mobileNumber, pin: preset.pin, requestKey: randomUUID() },
    )
    assert.equal(ok.status, 'ReceiptGenerated')
  } finally {
    await pg.close()
  }
})
