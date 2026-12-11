import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createCaseTestDatabase, LIBRARIAN_ACCOUNT } from './circulation-case.test.helper.ts'
import { createCirculationService } from './circulation.service.ts'
import { createDeskCirculationService } from './desk-circulation.service.ts'

test('desk review and confirmation store the same cumulative fine on the loan in Postgres', async () => {
  const { pg, pool } = await createCaseTestDatabase()
  try {
    await pg.exec(await readFile(new URL('../../../../../database/supabase/098_return_fine_breakdown.sql', import.meta.url), 'utf8'))
    await pg.exec(`
      SET TIME ZONE 'America/Los_Angeles';
      ALTER TABLE users ADD COLUMN user_role text DEFAULT 'Student';
      ALTER TABLE titles ADD COLUMN record_type text DEFAULT 'Book', ADD COLUMN lifecycle_status text DEFAULT 'Active', ADD COLUMN max_borrowable_copies int;
      ALTER TABLE materials ADD COLUMN material_type text DEFAULT 'Book';
      ALTER TABLE borrowing_policy_versions ADD COLUMN effective_on date, ADD COLUMN return_opens_at time, ADD COLUMN return_closes_at time;
      ALTER TABLE admin_notifications ADD COLUMN book_title_id bigint;
      ALTER TABLE fines ADD COLUMN user_id bigint, ADD COLUMN fine_type text, ADD COLUMN calculation_basis text, ADD COLUMN overdue_units int,
        ADD COLUMN rate_applied numeric, ADD COLUMN maximum_cap_applied numeric, ADD COLUMN applied_date timestamp, ADD COLUMN finalized_at timestamp,
        ADD COLUMN notes text, ADD COLUMN updated_at timestamp;
      CREATE TABLE library_profile_settings (settings_id int PRIMARY KEY);
      INSERT INTO library_profile_settings VALUES (1);
      CREATE TABLE fine_policy_versions (fine_policy_id bigint PRIMARY KEY, hourly_rate numeric, daily_rate numeric, maximum_penalty numeric,
        effective_from timestamp, is_active int);
      INSERT INTO fine_policy_versions VALUES (4, 2, 10, 500, '2026-01-01', 1);
      CREATE TABLE library_operating_schedule (day_of_week int PRIMARY KEY, is_open boolean, opens_at time, closes_at time);
      INSERT INTO library_operating_schedule VALUES (3, true, '08:00', '19:00'), (4, true, '08:00', '19:00');
      CREATE TABLE library_closed_days (closed_date date PRIMARY KEY, reason text);
      CREATE TABLE in_library_uses (physical_copy_id bigint, research_inventory_id bigint, user_id bigint, ended_at timestamptz);
      CREATE TABLE reservations (reservation_id bigint, assigned_physical_copy_id bigint, reservation_status text);
      CREATE TABLE circulation_scan_receipts (request_id text PRIMARY KEY, actor_account_id bigint, operation text, payload_digest text, result jsonb);
      UPDATE borrow_transactions SET transaction_status='Borrowed', due_at='2026-12-16 08:59:00', returned_at=NULL WHERE transaction_id=900;
    `)
    const returnedAt = new Date('2026-12-17T09:50:00+08:00')
    const desk = createDeskCirculationService(pool, () => returnedAt)
    const actor = { accountId: LIBRARIAN_ACCOUNT, role: 'Librarian' }
    const preview = await desk.returnPreview(actor, { barcode: 'BOOK-50' })
    assert.equal(preview.finePreview?.finalAmount, 36)
    assert.equal(preview.finePreview?.policyVersionId, 4)
    assert.deepEqual((await pg.query('SELECT transaction_status, returned_at FROM borrow_transactions WHERE transaction_id=900')).rows,
      [{ transaction_status: 'Borrowed', returned_at: null }])
    assert.equal((await pg.query('SELECT fine_id FROM fines')).rows.length, 0)

    const input = { barcode: 'BOOK-50', expectedId: 900, kind: 'TakeHome', requestId: 'return-fine-00001', fineReviewToken: preview.fineReviewToken }
    const result = await desk.returnCopy(actor, input)
    assert.equal(result.fineAmount, 36)
    assert.equal(result.fineBreakdown.mode, 'finalized')
    assert.equal(result.fineBreakdown.evaluatedAt, returnedAt.toISOString())
    assert.deepEqual((await pg.query(`SELECT returned_at::text AS returned_at, return_fine_breakdown FROM borrow_transactions WHERE transaction_id=900`)).rows,
      [{ returned_at: '2026-12-17 09:50:00', return_fine_breakdown: result.fineBreakdown }])
    assert.deepEqual((await pg.query(`SELECT fine_amount::int AS amount, payment_status FROM fines WHERE transaction_id=900`)).rows,
      [{ amount: 36, payment_status: 'Unpaid' }])
    assert.equal((await desk.returnCopy(actor, input)).replayed, true)
    await assert.rejects(desk.returnCopy(actor, { ...input, requestId: 'return-fine-00002' }), { code: 'DESK_RETURN_STALE' })

    await pg.exec(`UPDATE fine_policy_versions SET hourly_rate=5, daily_rate=20; DELETE FROM library_operating_schedule`)
    const saved = await createCirculationService(pool).calculatePenalty(900)
    assert.equal(saved.amount, 36)
    assert.deepEqual(saved.fineBreakdown, result.fineBreakdown)
    assert.deepEqual((await pg.query(`SELECT return_fine_breakdown FROM borrow_transactions WHERE transaction_id=901`)).rows,
      [{ return_fine_breakdown: null }])

    await pg.exec(`
      INSERT INTO borrow_transactions (transaction_id,user_id,material_id,physical_copy_id,transaction_status,due_at)
        VALUES (902,8,101,51,'Borrowed','2026-12-18 08:59:00');
      INSERT INTO fines (transaction_id,user_id,fine_type,fine_amount,payment_status) VALUES (902,8,'Overdue',25,'Accruing');
    `)
    const onTime = await createCirculationService(pool, () => returnedAt).returnBook(LIBRARIAN_ACCOUNT, 902)
    assert.equal(onTime.fineBreakdown?.finalAmount, 0)
    assert.deepEqual((await pg.query(`SELECT fine_amount::int AS amount, payment_status FROM fines WHERE transaction_id=902`)).rows,
      [{ amount: 0, payment_status: 'Waived' }])
  } finally {
    await pg.close()
  }
})
