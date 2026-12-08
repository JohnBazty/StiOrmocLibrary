import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { toPgPlaceholders } from '../../config/sql.js'
import { validateCashPayment } from '../fines/fines.validation.ts'
import { createServiceChargesService } from '../service-charges/service-charges.service.ts'

const migrationPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../database/supabase/092_gcash_payment_records.sql',
)

function pglitePool(pg: PGlite) {
  const exec = async (sql: string, args: unknown[] = []) => {
    const res = await pg.query(toPgPlaceholders(sql), args)
    if (/^\s*(INSERT|UPDATE|DELETE|REPLACE)/i.test(sql)) {
      const firstRow = res.rows[0] as Record<string, unknown> | undefined
      let insertId = 0
      if (firstRow) {
        for (const [k, v] of Object.entries(firstRow)) {
          if (/(_id|Id)$/i.test(k) && v != null && Number.isFinite(Number(v))) {
            insertId = Number(v)
            break
          }
        }
      }
      return [{ insertId, affectedRows: res.affectedRows ?? 0, rowCount: res.affectedRows ?? 0, rows: res.rows }, res]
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

test('validateCashPayment enforces single-bill rule and 13-digit reference for GCash', () => {
  assert.throws(
    () =>
      validateCashPayment({
        paymentMethod: 'GCash',
        gcashReference: '0012345678901',
        requestKey: 'req-gcash-multi-1',
        allocations: [
          { fineId: 1, amount: 20 },
          { fineId: 2, amount: 30 },
        ],
      }),
    { code: 'FINE_GCASH_SINGLE_BILL_ONLY' },
  )
  assert.throws(
    () =>
      validateCashPayment({
        paymentMethod: 'GCash',
        gcashReference: '12345',
        requestKey: 'req-gcash-badref',
        allocations: [{ fineId: 1, amount: 20 }],
      }),
    { code: 'GCASH_REFERENCE_INVALID' },
  )
  const ok = validateCashPayment({
    paymentMethod: 'GCash',
    gcashReference: '0012345678901',
    requestKey: 'req-gcash-ok-1',
    allocations: [{ fineId: 1, amount: 20 }],
  })
  assert.equal(ok.paymentMethod, 'GCash')
  assert.equal(ok.gcashReference, '0012345678901')
})

test('Service charge walk-in GCash records 13-digit ref and Librarian-only reversal reopens balance and notifies borrower', async () => {
  const pg = new PGlite()
  try {
    await pg.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE TABLE users (user_id BIGINT PRIMARY KEY, full_name VARCHAR(150) NOT NULL, school_id VARCHAR(30) NOT NULL, account_status TEXT NOT NULL DEFAULT 'Active');
      CREATE TABLE accounts (account_id BIGINT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(user_id), school_id VARCHAR(30) NOT NULL, role TEXT NOT NULL, account_status TEXT NOT NULL DEFAULT 'Active');
      CREATE TABLE print_requests (request_id BIGINT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(user_id), calculated_cost NUMERIC(10,2) NOT NULL);
      CREATE TABLE fines (fine_id BIGINT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(user_id), fine_amount NUMERIC(10,2) NOT NULL);
      CREATE TABLE lost_book_reports (lost_book_report_id BIGINT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(user_id), replacement_charge NUMERIC(10,2) NOT NULL);
      CREATE TABLE gcash_payment_settings (singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton), enabled BOOLEAN NOT NULL DEFAULT TRUE, version BIGINT NOT NULL DEFAULT 1, updated_by_user_id BIGINT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE TABLE print_payment_receipts (print_receipt_id BIGINT PRIMARY KEY, print_cash_payment_id BIGINT, request_id BIGINT, user_id BIGINT, receipt_status TEXT DEFAULT 'Issued', amount_received NUMERIC(10,2), payment_method TEXT DEFAULT 'Cash', received_by_user_id BIGINT);
      CREATE TABLE fine_payment_receipts (fine_payment_receipt_id BIGINT PRIMARY KEY, user_id BIGINT, receipt_status TEXT DEFAULT 'Issued', amount_received NUMERIC(10,2), payment_method TEXT DEFAULT 'Cash', received_by_user_id BIGINT);
      CREATE TABLE library_service_charges (
        charge_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(user_id),
        description TEXT NOT NULL,
        amount_assessed NUMERIC(10,2) NOT NULL,
        created_by_user_id BIGINT NOT NULL REFERENCES users(user_id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        charge_status TEXT NOT NULL DEFAULT 'Active',
        version INTEGER NOT NULL DEFAULT 1,
        request_key UUID NOT NULL UNIQUE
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
        receipt_status TEXT NOT NULL DEFAULT 'Issued',
        reversed_by_user_id BIGINT REFERENCES users(user_id),
        reversed_at TIMESTAMPTZ,
        reversal_reason TEXT,
        UNIQUE (charge_id, request_key)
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
      INSERT INTO users VALUES (1, 'Student One', '02000111111', 'Active'), (2, 'Head Librarian', 'LIB-001', 'Active'), (3, 'Desk Staff', 'STAFF-001', 'Active');
      INSERT INTO accounts VALUES (10, 1, '02000111111', 'Student', 'Active'), (20, 2, 'LIB-001', 'Librarian', 'Active'), (30, 3, 'STAFF-001', 'Staff', 'Active');
      INSERT INTO library_service_charges (user_id, description, amount_assessed, created_by_user_id, request_key)
        VALUES (1, 'ID lamination', 25.00, 2, gen_random_uuid());
    `)
    await pg.exec(await readFile(migrationPath, 'utf8'))

    const svc = createServiceChargesService(pglitePool(pg))
    const staff = { accountId: 30, role: 'Staff' }
    const librarian = { accountId: 20, role: 'Librarian' }

    const receipt = await svc.recordCash(staff, 1, {
      amount_paid: '25.00',
      request_key: randomUUID(),
      payment_method: 'GCash',
      gcash_reference: '7776665554443',
    })
    assert.equal(receipt.paymentMethod, 'GCash')
    assert.equal(receipt.gcashReference, '7776665554443')
    assert.equal(receipt.status, 'Issued')

    // Staff cannot reverse
    await assert.rejects(
      svc.reverseReceipt(staff, receipt.servicePaymentId, { reason: 'Entered wrong charge by mistake' }),
      { status: 403 },
    )

    // Librarian reverses
    const reversed = await svc.reverseReceipt(librarian, receipt.servicePaymentId, {
      reason: 'Entered wrong charge by mistake at counter',
    })
    assert.equal(reversed.status, 'Reversed')
    assert.match(String(reversed.reversalReason), /wrong charge/i)

    const notices = await pg.query<{ count: string }>('SELECT count(*)::text AS count FROM notifications WHERE user_id = 1')
    assert.equal(Number(notices.rows[0].count), 1)
  } finally {
    await pg.close()
  }
})
