import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const migrationPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../database/supabase/093_printing_refunds_receipt_delivery_and_lost_book_rules.sql',
)

const SHA = 'b'.repeat(64)

async function setupBaseSchema(pg: PGlite) {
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
    CREATE TABLE print_requests (
      request_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      calculated_cost NUMERIC(10,2) NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'Paid',
      job_status TEXT NOT NULL DEFAULT 'Pending'
    );
    CREATE TABLE print_payment_receipts (
      print_receipt_id BIGINT PRIMARY KEY,
      request_id BIGINT NOT NULL REFERENCES print_requests(request_id),
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      receipt_number VARCHAR(32) NOT NULL UNIQUE
    );
    CREATE TABLE fine_payment_receipts (
      fine_payment_receipt_id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(user_id),
      receipt_number VARCHAR(32) NOT NULL UNIQUE
    );
    CREATE TABLE library_service_cash_payments (
      service_payment_id BIGINT PRIMARY KEY,
      receipt_number VARCHAR(32) NOT NULL UNIQUE
    );

    INSERT INTO users VALUES (1, 'Student One', '02000123456', 'Active'), (2, 'Librarian One', 'LIB-001', 'Active');
    INSERT INTO accounts VALUES (10, 1, '02000123456', 'Student', 'Active'), (20, 2, 'LIB-001', 'Librarian', 'Active');
    INSERT INTO print_requests VALUES (101, 1, 25.00, 'Paid', 'Pending'), (102, 1, 30.00, 'Paid', 'Pending');
    INSERT INTO print_payment_receipts VALUES (501, 101, 1, 'PG-20261208-000501');
    INSERT INTO fine_payment_receipts VALUES (601, 1, 'FG-20261208-000601');
    INSERT INTO library_service_cash_payments VALUES (701, 'SG-20261208-000701');
  `)
}

test('093 migration enforces refund state checks, unique open/ref indexes, receipt delivery source check, lost-book rules, and RLS', async () => {
  const pg = new PGlite()
  try {
    await setupBaseSchema(pg)
    const sql = await readFile(migrationPath, 'utf8')
    await pg.exec(sql)

    // 1. GCash refund requires recipient name + 09XXXXXXXXX mobile; reason >= 10 chars
    await assert.rejects(
      pg.query(
        `INSERT INTO print_payment_refunds
          (request_id, user_id, requested_by_account_id, initiated_by, refund_method, refund_amount_php, reason, request_key)
         VALUES (101, 1, 10, 'Borrower', 'GCash', 25.00, 'Need to cancel before printing starts', gen_random_uuid())`,
      ),
    )
    await assert.rejects(
      pg.query(
        `INSERT INTO print_payment_refunds
          (request_id, user_id, requested_by_account_id, initiated_by, refund_method, refund_amount_php, reason, recipient_gcash_name, recipient_gcash_mobile, request_key)
         VALUES (101, 1, 10, 'Borrower', 'GCash', 25.00, 'short', 'Juan Dela Cruz', '09171234567', gen_random_uuid())`,
      ),
    )
    await assert.rejects(
      pg.query(
        `INSERT INTO print_payment_refunds
          (request_id, user_id, requested_by_account_id, initiated_by, refund_method, refund_amount_php, reason, recipient_gcash_name, recipient_gcash_mobile, request_key)
         VALUES (101, 1, 10, 'Borrower', 'GCash', 25.00, 'Need to cancel before printing starts', 'Juan Dela Cruz', '12345678901', gen_random_uuid())`,
      ),
    )

    // 2. Valid GCash refund request + single-open-refund per request partial unique index
    const first = await pg.query<{ refund_id: string }>(
      `INSERT INTO print_payment_refunds
        (request_id, user_id, requested_by_account_id, initiated_by, refund_method, refund_amount_php, reason, recipient_gcash_name, recipient_gcash_mobile, request_key)
       VALUES (101, 1, 10, 'Borrower', 'GCash', 25.00, 'Uploaded wrong document version before printing.', 'Juan Dela Cruz', '09171234567', gen_random_uuid())
       RETURNING refund_id`,
    )
    const refundId = first.rows[0].refund_id

    await assert.rejects(
      pg.query(
        `INSERT INTO print_payment_refunds
          (request_id, user_id, requested_by_account_id, initiated_by, refund_method, refund_amount_php, reason, request_key)
         VALUES (101, 1, 10, 'Borrower', 'Cash', 25.00, 'Second concurrent open refund must fail.', gen_random_uuid())`,
      ),
    )

    // 3. Completing a GCash refund requires refund_number, 13-digit gcash_refund_reference, and proof_storage_key
    await assert.rejects(
      pg.query(
        `UPDATE print_payment_refunds
         SET refund_status = 'Completed', completed_by_user_id = 2, completed_at = NOW(), refund_number = 'RF-20261208-000001'
         WHERE refund_id = $1`,
        [refundId],
      ),
    )
    await pg.query(
      `UPDATE print_payment_refunds
       SET refund_status = 'Completed', reviewed_by_user_id = 2, reviewed_at = NOW(),
           completed_by_user_id = 2, completed_at = NOW(), refund_number = 'RF-20261208-000001',
           gcash_refund_reference = '1234567890123',
           proof_storage_key = 'payment-proofs/00000000-0000-4000-8000-000000000001.png',
           proof_mime_type = 'image/png', proof_byte_size = 2048, proof_sha256 = $2
       WHERE refund_id = $1`,
      [refundId, SHA],
    )

    // 4. Duplicate completed GCash refund reference fails across requests
    await assert.rejects(
      pg.query(
        `INSERT INTO print_payment_refunds
          (request_id, user_id, requested_by_account_id, initiated_by, refund_method, refund_amount_php, reason,
           recipient_gcash_name, recipient_gcash_mobile, refund_status, reviewed_by_user_id, reviewed_at,
           completed_by_user_id, completed_at, refund_number, gcash_refund_reference, proof_storage_key,
           proof_mime_type, proof_byte_size, proof_sha256, request_key)
         VALUES (102, 1, 20, 'Librarian', 'GCash', 30.00, 'Printer jammed during printing job.',
           'Juan Dela Cruz', '09171234567', 'Completed', 2, NOW(), 2, NOW(), 'RF-20261208-000002', '1234567890123',
           'payment-proofs/00000000-0000-4000-8000-000000000002.png', 'image/png', 2048, $1, gen_random_uuid())`,
        [SHA],
      ),
    )

    // 5. Reject requires review_note >= 10 chars
    const cashReq = await pg.query<{ refund_id: string }>(
      `INSERT INTO print_payment_refunds
        (request_id, user_id, requested_by_account_id, initiated_by, refund_method, refund_amount_php, reason, request_key)
       VALUES (102, 1, 10, 'Borrower', 'Cash', 30.00, 'Changed mind before printing began.', gen_random_uuid())
       RETURNING refund_id`,
    )
    await assert.rejects(
      pg.query(
        `UPDATE print_payment_refunds
         SET refund_status = 'Rejected', reviewed_by_user_id = 2, reviewed_at = NOW(), review_note = 'no'
         WHERE refund_id = $1`,
        [cashReq.rows[0].refund_id],
      ),
    )

    // 6. payment_receipt_deliveries enforces num_nonnulls(...) = 1
    await assert.rejects(
      pg.query(
        `INSERT INTO payment_receipt_deliveries
          (receipt_kind, print_receipt_id, fine_payment_receipt_id, recipient_user_id, sent_by_user_id, sent_by_account_id, delivery_channel, request_key)
         VALUES ('Printing', 501, 601, 1, 2, 20, 'InApp', gen_random_uuid())`,
      ),
    )
    await assert.rejects(
      pg.query(
        `INSERT INTO payment_receipt_deliveries
          (receipt_kind, recipient_user_id, sent_by_user_id, sent_by_account_id, delivery_channel, request_key)
         VALUES ('Printing', 1, 2, 20, 'InApp', gen_random_uuid())`,
      ),
    )
    await pg.query(
      `INSERT INTO payment_receipt_deliveries
        (receipt_kind, print_refund_id, recipient_user_id, sent_by_user_id, sent_by_account_id, delivery_channel, message_note, request_key)
       VALUES ('PrintingRefund', $1, 1, 2, 20, 'Both', 'Refund completed via GCash.', gen_random_uuid())`,
      [refundId],
    )

    // 7. lost_book_settings seeded singleton, enforces >= 1 option enabled and deadline 1..90
    const settings = await pg.query<{ allow_replace_copy: boolean; allow_pay_book_price: boolean; version: string }>(`SELECT allow_replace_copy, allow_pay_book_price, version FROM lost_book_settings`)
    assert.equal(settings.rows.length, 1)
    assert.equal(settings.rows[0].allow_replace_copy, true)
    assert.equal(settings.rows[0].allow_pay_book_price, true)

    await assert.rejects(
      pg.query(`UPDATE lost_book_settings SET allow_replace_copy = FALSE, allow_pay_book_price = FALSE WHERE singleton = TRUE`),
    )
    await assert.rejects(
      pg.query(`UPDATE lost_book_settings SET replacement_deadline_days = 0 WHERE singleton = TRUE`),
    )
    await assert.rejects(
      pg.query(`UPDATE lost_book_settings SET replacement_deadline_days = 91 WHERE singleton = TRUE`),
    )
    await pg.query(`UPDATE lost_book_settings SET replacement_deadline_days = 14 WHERE singleton = TRUE`)

    // 8. RLS enabled on all 5 new tables
    const rls = await pg.query<{ relname: string; relrowsecurity: boolean }>(
      `SELECT relname, relrowsecurity FROM pg_class
       WHERE relname IN (
         'print_payment_refunds',
         'print_payment_refund_events',
         'payment_receipt_deliveries',
         'lost_book_settings',
         'lost_book_setting_events'
       )
       ORDER BY relname`,
    )
    assert.deepEqual(rls.rows, [
      { relname: 'lost_book_setting_events', relrowsecurity: true },
      { relname: 'lost_book_settings', relrowsecurity: true },
      { relname: 'payment_receipt_deliveries', relrowsecurity: true },
      { relname: 'print_payment_refund_events', relrowsecurity: true },
      { relname: 'print_payment_refunds', relrowsecurity: true },
    ])
  } finally {
    await pg.close()
  }
})
