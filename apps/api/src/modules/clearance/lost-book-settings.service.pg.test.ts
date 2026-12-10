import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from '../../config/db.js'
import { toPgPlaceholders } from '../../config/sql.js'
import { createLostBookSettingsService, readLostBookSettings } from './lost-book-settings.service.ts'

const migrationPath = path.resolve(
  import.meta.dirname,
  '../../../../../database/supabase/093_printing_refunds_receipt_delivery_and_lost_book_rules.sql',
)
const customOptionsMigrationPath = path.resolve(
  import.meta.dirname,
  '../../../../../database/supabase/095_lost_book_custom_settlement_options.sql',
)

function createPglitePool(pg: PGlite): Pool {
  const execute = async <T = RowDataPacket[] | ResultSetHeader>(sql: string, params: unknown[] = []): Promise<[T, unknown]> => {
    const result = await pg.query(toPgPlaceholders(sql), params)
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql) && !/RETURNING\s+/i.test(sql)) {
      return [{ affectedRows: result.affectedRows ?? 0, insertId: 0 } as unknown as T, []]
    }
    return [result.rows as unknown as T, []]
  }
  const connection = {
    execute,
    async beginTransaction() { await pg.exec('BEGIN') },
    async commit() { await pg.exec('COMMIT') },
    async rollback() { await pg.exec('ROLLBACK') },
    release() {},
  } as unknown as PoolConnection
  return {
    execute,
    async getConnection() { return connection },
  } as unknown as Pool
}

async function setupPglite() {
  const pg = new PGlite()
  await pg.exec(`
    SET TIME ZONE 'Asia/Manila';
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
    END $$;
    CREATE TABLE users (
      user_id BIGINT PRIMARY KEY,
      full_name TEXT NOT NULL,
      user_role TEXT NOT NULL
    );
    CREATE TABLE accounts (
      account_id BIGINT PRIMARY KEY,
      user_id BIGINT REFERENCES users(user_id),
      role TEXT NOT NULL,
      account_status TEXT NOT NULL DEFAULT 'Active'
    );
    CREATE TABLE print_requests (request_id BIGINT PRIMARY KEY);
    CREATE TABLE print_payment_receipts (print_receipt_id BIGINT PRIMARY KEY);
    CREATE TABLE fine_payment_receipts (fine_payment_receipt_id BIGINT PRIMARY KEY);
    CREATE TABLE library_service_cash_payments (service_payment_id BIGINT PRIMARY KEY);
    CREATE TABLE lost_book_reports (lost_book_report_id BIGINT PRIMARY KEY);

    INSERT INTO users(user_id, full_name, user_role) VALUES
      (1, 'Head Librarian', 'Librarian'),
      (2, 'Library Assistant', 'Staff'),
      (3, 'Student Borrower', 'Student');
    INSERT INTO accounts(account_id, user_id, role) VALUES
      (10, 1, 'Librarian'),
      (20, 2, 'Staff'),
      (30, 3, 'Student');
  `)
  await pg.exec(readFileSync(migrationPath, 'utf8'))
  await pg.exec(readFileSync(customOptionsMigrationPath, 'utf8'))
  return { pg, pool: createPglitePool(pg) }
}

test('getAdminSettings returns seeded defaults for Librarian and rejects Staff/Student', async () => {
  const { pg, pool } = await setupPglite()
  try {
    const service = createLostBookSettingsService(pool)
    const data = await service.getAdminSettings({ accountId: 10, role: 'Librarian' })
    assert.equal(data.settings.allowReplaceCopy, true)
    assert.equal(data.settings.allowPayBookPrice, true)
    assert.equal(data.settings.requireSameTitleEdition, true)
    assert.equal(data.settings.replacementDeadlineDays, null)
    assert.equal(data.settings.allowSupplierQuotationFallback, true)
    assert.equal(data.settings.borrowerInstructions, null)
    assert.equal(data.settings.version, 1)
    assert.deepEqual(data.history, [])

    await assert.rejects(
      service.getAdminSettings({ accountId: 20, role: 'Staff' }),
      (error: { status?: number; code?: string }) => error.status === 403 && error.code === 'LOST_BOOK_SETTINGS_FORBIDDEN',
    )
    await assert.rejects(
      service.getAdminSettings({ accountId: 30, role: 'Student' }),
      (error: { status?: number; code?: string }) => error.status === 403 && error.code === 'LOST_BOOK_SETTINGS_FORBIDDEN',
    )
  } finally {
    await pg.close()
  }
})

test('updateAdminSettings updates rules, bumps version, logs audit history, and enforces optimistic concurrency', async () => {
  const { pg, pool } = await setupPglite()
  try {
    const service = createLostBookSettingsService(pool)
    const updated = await service.updateAdminSettings(
      { accountId: 10, role: 'Librarian' },
      {
        allowReplaceCopy: true,
        allowPayBookPrice: false,
        requireSameTitleEdition: true,
        replacementDeadlineDays: 14,
        allowSupplierQuotationFallback: false,
        borrowerInstructions: 'Bring an exact replacement copy to the circulation desk within 14 days.',
        version: 1,
        reason: 'Campus policy requires physical replacement copies this semester.',
      },
    )

    assert.equal(updated.settings.allowReplaceCopy, true)
    assert.equal(updated.settings.allowPayBookPrice, false)
    assert.equal(updated.settings.replacementDeadlineDays, 14)
    assert.equal(updated.settings.allowSupplierQuotationFallback, false)
    assert.equal(updated.settings.borrowerInstructions, 'Bring an exact replacement copy to the circulation desk within 14 days.')
    assert.equal(updated.settings.version, 2)
    assert.equal(updated.settings.updatedByName, 'Head Librarian')
    assert.equal(updated.history.length, 1)
    assert.equal(updated.history[0]?.version, 2)
    assert.equal(updated.history[0]?.reason, 'Campus policy requires physical replacement copies this semester.')
    assert.equal(updated.history[0]?.actorName, 'Head Librarian')
    assert.equal(updated.history[0]?.snapshot.allowPayBookPrice, false)

    // Stale version fails with 409 conflict
    await assert.rejects(
      service.updateAdminSettings(
        { accountId: 10, role: 'Librarian' },
        {
          allowReplaceCopy: true,
          allowPayBookPrice: true,
          requireSameTitleEdition: true,
          replacementDeadlineDays: null,
          allowSupplierQuotationFallback: true,
          borrowerInstructions: null,
          version: 1,
          reason: 'Stale version attempt',
        },
      ),
      (error: { status?: number; code?: string }) => error.status === 409 && error.code === 'LOST_BOOK_SETTINGS_CONFLICT',
    )

    // Borrower read-only policy reflects the updated settings without history/internal metadata
    const borrowerPolicy = await service.getBorrowerPolicy({ accountId: 30, role: 'Student' })
    assert.equal(borrowerPolicy.allowReplaceCopy, true)
    assert.equal(borrowerPolicy.allowPayBookPrice, false)
    assert.equal(borrowerPolicy.replacementDeadlineDays, 14)
    assert.equal(borrowerPolicy.borrowerInstructions, 'Bring an exact replacement copy to the circulation desk within 14 days.')
    assert.equal('version' in borrowerPolicy, false)
    assert.equal('updatedByName' in borrowerPolicy, false)

    // Helper readLostBookSettings returns persisted values
    const live = await readLostBookSettings(pool)
    assert.equal(live.allowPayBookPrice, false)
    assert.equal(live.replacementDeadlineDays, 14)
  } finally {
    await pg.close()
  }
})

test('updateAdminSettings rejects invalid combinations, deadline range, instructions length, and missing reason', async () => {
  const { pg, pool } = await setupPglite()
  try {
    const service = createLostBookSettingsService(pool)

    await assert.rejects(
      service.updateAdminSettings(
        { accountId: 10, role: 'Librarian' },
        {
          allowReplaceCopy: false,
          allowPayBookPrice: false,
          requireSameTitleEdition: true,
          replacementDeadlineDays: null,
          allowSupplierQuotationFallback: true,
          borrowerInstructions: null,
          version: 1,
          reason: 'Turn off both options',
        },
      ),
      (error: { status?: number; code?: string }) => error.status === 422 && error.code === 'LOST_BOOK_OPTION_REQUIRED',
    )

    await assert.rejects(
      service.updateAdminSettings(
        { accountId: 10, role: 'Librarian' },
        {
          allowReplaceCopy: true,
          allowPayBookPrice: true,
          requireSameTitleEdition: true,
          replacementDeadlineDays: 91,
          allowSupplierQuotationFallback: true,
          borrowerInstructions: null,
          version: 1,
          reason: 'Deadline too long',
        },
      ),
      (error: { status?: number; code?: string }) => error.status === 422 && error.code === 'LOST_BOOK_DEADLINE_INVALID',
    )

    await assert.rejects(
      service.updateAdminSettings(
        { accountId: 10, role: 'Librarian' },
        {
          allowReplaceCopy: true,
          allowPayBookPrice: true,
          requireSameTitleEdition: true,
          replacementDeadlineDays: 0,
          allowSupplierQuotationFallback: true,
          borrowerInstructions: null,
          version: 1,
          reason: 'Deadline zero',
        },
      ),
      (error: { status?: number; code?: string }) => error.status === 422 && error.code === 'LOST_BOOK_DEADLINE_INVALID',
    )

    await assert.rejects(
      service.updateAdminSettings(
        { accountId: 10, role: 'Librarian' },
        {
          allowReplaceCopy: true,
          allowPayBookPrice: true,
          requireSameTitleEdition: true,
          replacementDeadlineDays: 10,
          allowSupplierQuotationFallback: true,
          borrowerInstructions: 'x'.repeat(1001),
          version: 1,
          reason: 'Long instructions',
        },
      ),
      (error: { status?: number; code?: string }) => error.status === 422 && error.code === 'LOST_BOOK_INSTRUCTIONS_TOO_LONG',
    )

    await assert.rejects(
      service.updateAdminSettings(
        { accountId: 10, role: 'Librarian' },
        {
          allowReplaceCopy: true,
          allowPayBookPrice: true,
          requireSameTitleEdition: true,
          replacementDeadlineDays: 10,
          allowSupplierQuotationFallback: true,
          borrowerInstructions: null,
          version: 1,
          reason: 'ok',
        },
      ),
      (error: { status?: number; code?: string }) => error.status === 422 && error.code === 'LOST_BOOK_REASON_REQUIRED',
    )
  } finally {
    await pg.close()
  }
})

test('updateAdminSettings saves custom settlement options and rejects duplicate labels', async () => {
  const { pg, pool } = await setupPglite()
  try {
    const service = createLostBookSettingsService(pool)
    const updated = await service.updateAdminSettings(
      { accountId: 10, role: 'Librarian' },
      {
        allowReplaceCopy: false,
        allowPayBookPrice: false,
        requireSameTitleEdition: true,
        replacementDeadlineDays: null,
        allowSupplierQuotationFallback: false,
        borrowerInstructions: null,
        customSettlementOptions: [
          {
            id: 'donate-equivalent',
            label: 'Donate approved replacement title',
            description: 'Librarian approves an equivalent subject title.',
            enabled: true,
          },
        ],
        version: 1,
        reason: 'Add approved custom settlement option.',
      },
    )

    assert.equal(updated.settings.customSettlementOptions.length, 1)
    assert.equal(updated.settings.customSettlementOptions[0]?.label, 'Donate approved replacement title')
    assert.equal(updated.settings.customSettlementOptions[0]?.enabled, true)

    await assert.rejects(
      service.updateAdminSettings(
        { accountId: 10, role: 'Librarian' },
        {
          allowReplaceCopy: true,
          allowPayBookPrice: true,
          requireSameTitleEdition: true,
          replacementDeadlineDays: null,
          allowSupplierQuotationFallback: true,
          borrowerInstructions: null,
          customSettlementOptions: [
            { id: 'opt-1', label: 'Installment Plan', description: null, enabled: true },
            { id: 'opt-2', label: 'installment plan', description: null, enabled: true },
          ],
          version: 2,
          reason: 'Duplicate custom option test',
        },
      ),
      (error: { status?: number; code?: string }) => error.status === 422 && error.code === 'LOST_BOOK_CUSTOM_OPTION_DUPLICATE',
    )
  } finally {
    await pg.close()
  }
})
