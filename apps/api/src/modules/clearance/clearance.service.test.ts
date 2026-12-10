import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from '../../config/db.js'
import { createClearanceService } from './clearance.service.ts'

test('admin clearance list exposes pending lost-book reports for review', async () => {
  const database = {
    async execute(sql: string) {
      if (sql.includes("WHERE l.report_status='Pending'")) return [[{
        lost_book_report_id: 12, user_id: 7, school_id: '02000871654',
        full_name: 'Test Borrower', user_role: 'Student', title: 'Emma',
        reported_at: '2026-09-26T01:00:00.000Z',
      }]]
      return [[]]
    },
  } as unknown as Pool

  const result = await createClearanceService(database).list({ role: 'Admin' }, {})
  assert.deepEqual(result.pendingLostReports, [{
    lostBookReportId: 12, userId: 7, schoolId: '02000871654',
    borrowerName: 'Test Borrower', role: 'Student', title: 'Emma',
    reportedAt: '2026-09-26T01:00:00.000Z',
  }])
})

test('a lost-book charge taken from the book price blocks clearance like a quoted charge', async () => {
  const database = {
    async execute(sql: string) {
      if (sql.includes('FROM users u WHERE u.user_id = ?')) return [[{ user_id: 7, school_id: 'STI-7', full_name: 'Borrower', account_status: 'Active' }]]
      if (sql.includes('FROM lost_book_reports l INNER JOIN borrow_transactions')) return [[{
        lost_book_report_id: 3, transaction_id: 900, report_status: 'Confirmed', replacement_charge: '450.00',
        charge_resolution: 'Book Price', payment_status: 'Unpaid', title: 'Clean Code',
      }]]
      return [[]]
    },
  } as unknown as Pool
  const result = await createClearanceService(database).compute(7, false)
  assert.equal(result.status, 'Not Cleared')
  assert.equal(result.summary.unpaidReplacementCharges, 450)
  assert.equal(result.summary.blockCount, 1)
})

test('clearance totals and lost-charge payment accept book-price charges', async () => {
  const seen: string[] = []
  const database = { async execute(sql: string) { seen.push(sql); return [[]] } } as unknown as Pool
  await createClearanceService(database).exportRows({ role: 'Librarian' } as never)
  await assert.rejects(createClearanceService(database).settleLostCharge({ role: 'Librarian', accountId: 1 } as never, 3))
  const lostSql = seen.filter((sql) => sql.includes('lost_book_reports'))
  assert.equal(lostSql.length, 2)
  for (const sql of lostSql) assert.match(sql, /charge_resolution IN \('Quoted','Book Price'\)/)
})

function lostDecisionDatabase(report: { title_price: string | null; current_quotation_id: number | null; current_quotation_amount: string | null }) {
  const state = { reportUpdate: null as unknown[] | null, archivedCopy: false, markedLoanLost: false, messages: [] as string[], commits: 0, rollbacks: 0 }
  const connection = {
    async beginTransaction() {}, async commit() { state.commits += 1 }, async rollback() { state.rollbacks += 1 }, release() {},
    async execute(sql: string, values: unknown[] = []) {
      if (sql.includes('SELECT user_id FROM accounts')) return [[{ user_id: 2 }]]
      if (sql.includes('FROM lost_book_reports l INNER JOIN borrow_transactions')) return [[{
        lost_book_report_id: 3, transaction_id: 900, user_id: 7, report_status: 'Pending', material_id: 100, physical_copy_id: 50, title: 'Clean Code', ...report,
      }]]
      if (sql.startsWith('UPDATE lost_book_reports')) { state.reportUpdate = values; return [{ affectedRows: 1 }] }
      if (sql.includes('UPDATE borrow_transactions') && sql.includes("transaction_status='Lost'")) { state.markedLoanLost = true; return [{ affectedRows: 1 }] }
      if (sql.includes('UPDATE physical_copies') && sql.includes("lifecycle_status='Archived'")) { state.archivedCopy = true; return [{ affectedRows: 1 }] }
      if (sql.includes('INSERT INTO notifications') || sql.includes('INSERT INTO admin_notifications')) { state.messages.push(String(values.find((value) => typeof value === 'string' && value.includes('Clean Code')) ?? '')); return [{ affectedRows: 1, insertId: 1 }] }
      return [{ affectedRows: 1 }]
    },
  }
  return { state, database: { getConnection: async () => connection, execute: connection.execute.bind(connection) } as unknown as Pool }
}

test('confirming a lost book charges the book price with no extra fee, even when a quotation exists', async () => {
  const { state, database } = lostDecisionDatabase({ title_price: '450.00', current_quotation_id: 8, current_quotation_amount: '700.00' })
  await createClearanceService(database).decideLost({ role: 'Librarian', accountId: 20 }, 3, { status: 'Confirmed' })
  const [quotationId, purchasePriceSnapshot, charge, resolution] = state.reportUpdate ?? []
  assert.deepEqual({ quotationId, purchasePriceSnapshot, charge, resolution }, { quotationId: null, purchasePriceSnapshot: 450, charge: 450, resolution: 'Book Price' })
  assert.equal(state.archivedCopy, true)
  assert.equal(state.markedLoanLost, true)
  assert.ok(state.messages.every((message) => message.includes('PHP 450.00')))
  assert.equal(state.commits, 1)
})

test('confirming a lost book with no book price falls back to the supplier quotation, then to awaiting quotation', async () => {
  const quoted = lostDecisionDatabase({ title_price: null, current_quotation_id: 8, current_quotation_amount: '700.00' })
  await createClearanceService(quoted.database).decideLost({ role: 'Librarian', accountId: 20 }, 3, { status: 'Confirmed' })
  assert.deepEqual(quoted.state.reportUpdate?.slice(0, 4), [8, null, 700, 'Quoted'])
  const none = lostDecisionDatabase({ title_price: '0.00', current_quotation_id: null, current_quotation_amount: null })
  await createClearanceService(none.database).decideLost({ role: 'Librarian', accountId: 20 }, 3, { status: 'Confirmed' })
  assert.deepEqual(none.state.reportUpdate?.slice(0, 4), [null, null, 0, 'Awaiting Quotation'])
})

test('the librarian enters the book price before confirming, and that price becomes the charge', async () => {
  const { state, database } = lostDecisionDatabase({ title_price: '450.00', current_quotation_id: null, current_quotation_amount: null })
  await createClearanceService(database).decideLost({ role: 'Librarian', accountId: 20 }, 3, { status: 'Confirmed', resolution: 'Pay', book_price: '520' })
  assert.deepEqual(state.reportUpdate?.slice(0, 4), [null, 520, 520, 'Book Price'])
  assert.ok(state.messages.some((message) => message.includes('PHP 520.00')))
  await assert.rejects(
    createClearanceService(database).decideLost({ role: 'Librarian', accountId: 20 }, 3, { status: 'Confirmed', resolution: 'Pay', book_price: '-5' }),
    (error: { code?: string }) => error.code === 'LOST_BOOK_CHARGE_INVALID',
  )
})

test('choosing Replace copy confirms the loss with no charge, waiting for the replacement book', async () => {
  const { state, database } = lostDecisionDatabase({ title_price: '450.00', current_quotation_id: null, current_quotation_amount: null })
  await createClearanceService(database).decideLost({ role: 'Librarian', accountId: 20 }, 3, { status: 'Confirmed', resolution: 'Replace' })
  assert.deepEqual(state.reportUpdate?.slice(0, 4), [null, 450, 0, 'Awaiting Replacement'])
  assert.equal(state.archivedCopy, true)
  assert.equal(state.markedLoanLost, true)
  assert.ok(state.messages.some((message) => message.includes('replacement copy')))
  assert.equal(state.commits, 1)
})

test('the clearance detail exposes the book price for a pending lost-book report', async () => {
  const database = {
    async execute(sql: string) {
      if (sql.includes('FROM users u WHERE u.user_id = ?')) return [[{ user_id: 7, school_id: 'STI-7', full_name: 'Borrower', account_status: 'Active' }]]
      if (sql.includes('FROM lost_book_reports l INNER JOIN borrow_transactions')) {
        assert.match(sql, /COALESCE\(pc\.cost_php,\s*t\.purchase_price\) AS title_price/)
        return [[{ lost_book_report_id: 3, transaction_id: 900, report_status: 'Pending', replacement_charge: '0.00', charge_resolution: 'Awaiting Review', payment_status: 'Unpaid', title: 'Clean Code', title_price: '450.00' }]]
      }
      return [[]]
    },
  } as unknown as Pool
  const result = await createClearanceService(database).compute(7, false)
  assert.equal(result.lostBooks[0].titlePrice, 450)
})

function resolutionDatabase(report: { charge_resolution: string; payment_status: string }) {
  const state = { updates: [] as string[], commits: 0 }
  const connection = {
    async beginTransaction() {}, async commit() { state.commits += 1 }, async rollback() {}, release() {},
    async execute(sql: string) {
      if (sql.includes('SELECT user_id FROM accounts')) return [[{ user_id: 2 }]]
      if (sql.includes('FROM lost_book_reports l JOIN borrow_transactions')) return [[{
        lost_book_report_id: 3, transaction_id: 900, user_id: 7, report_status: 'Confirmed', title_id: 10, title: 'Clean Code',
        current_quotation_id: 8, current_quotation_amount: '700.00', replacement_charge: '450.00', ...report,
      }]]
      if (sql.startsWith('UPDATE lost_book_reports')) { state.updates.push(sql); return [{ affectedRows: 1 }] }
      return [{ affectedRows: 1, insertId: 1 }]
    },
  }
  return { state, database: { getConnection: async () => connection } as unknown as Pool }
}

test('a wrong unpaid book-price charge can be waived with a documented reason, but not re-charged from a quotation', async () => {
  const waivable = resolutionDatabase({ charge_resolution: 'Book Price', payment_status: 'Unpaid' })
  const result = await createClearanceService(waivable.database).resolveLost({ role: 'Librarian', accountId: 20 }, 3, { action: 'Waive', reason: 'Book found undamaged in the return bin.' })
  assert.equal(result.chargeResolution, 'Waived')
  assert.match(waivable.state.updates[0], /charge_resolution='Waived'/)
  assert.match(waivable.state.updates[0], /replacement_charge=0/, 'desk, fines and dashboard totals read replacement_charge, so a waiver must zero it')
  for (const [report, body] of [
    [{ charge_resolution: 'Book Price', payment_status: 'Unpaid' }, { action: 'Charge' }],
    [{ charge_resolution: 'Book Price', payment_status: 'Paid' }, { action: 'Waive', reason: 'Too late to waive this one.' }],
  ] as const) {
    const blocked = resolutionDatabase(report)
    await assert.rejects(createClearanceService(blocked.database).resolveLost({ role: 'Librarian', accountId: 20 }, 3, body),
      (error: { code?: string }) => error.code === 'LOST_BOOK_ALREADY_RESOLVED')
    assert.equal(blocked.state.updates.length, 0)
  }
})


function projectedClearanceDatabase(activeLoans = 0) {
  const statements: string[] = []
  const borrower = { user_id: 7, school_id: 'STI-7', full_name: 'Borrower', account_status: 'Active', course_or_strand: 'BSIT' }
  const database = { async execute(sql: string) {
    statements.push(sql)
    if (sql.includes('FROM users u WHERE u.user_id = ?')) return [[borrower]]
    if (sql.includes("WHERE u.user_role='Student' ORDER BY")) return [[{ ...borrower, active_loans: activeLoans, unpaid_fines: 28, unpaid_replacement: 0 }]]
    if (sql.includes('FROM fines f')) return [[{ fine_id: 2, fine_amount: 28, title: '1984', calculation_basis: 'Hourly' }]]
    if (sql.includes('FROM borrow_transactions bt INNER JOIN materials') && activeLoans) return [[{ transaction_id: 3, title: '1984', fine_id: 2, current_fine: 28 }]]
    return [[]]
  } } as unknown as Pool
  return { database, statements }
}

test('staff clearance list, detail, export and dashboard share verified credits without caching a practice standing', async () => {
  const { database, statements } = projectedClearanceDatabase()
  const service = createClearanceService(database, { staffPreviewCredits: async () => [
    { userId: 7, kind: 'Fine', targetId: 2, principalCentavos: 2800, paymentId: 'verified-payment' },
  ] })
  const actor = { accountId: 1, role: 'Librarian' }
  const detail = await service.detail(actor, 7)
  assert.equal(detail.status, 'Cleared')
  assert.equal(detail.summary.totalOutstanding, 0)
  assert.equal((await service.list(actor, {})).summary.cleared, 1)
  assert.equal((await service.exportRows(actor))[0].summary.totalOutstanding, 0)
  assert.equal((await service.activeStudentSummary(actor)).cleared, 1)
  assert.ok(statements.every(sql => /^\s*SELECT/i.test(sql)), 'Official clearance cache is untouched')
})

test('paid fines cannot clear unreturned books or another borrower clearance', async () => {
  const actor = { accountId: 1, role: 'Librarian' }
  const loan = projectedClearanceDatabase(1)
  const service = createClearanceService(loan.database, { staffPreviewCredits: async () => [
    { userId: 7, kind: 'Fine', targetId: 2, principalCentavos: 2800, paymentId: 'verified-payment' },
  ] })
  const detail = await service.detail(actor, 7)
  assert.equal(detail.status, 'Not Cleared')
  assert.equal(detail.summary.activeLoans, 1)
  assert.equal(detail.summary.totalOutstanding, 0)
  const other = createClearanceService(projectedClearanceDatabase().database, { staffPreviewCredits: async () => [
    { userId: 8, kind: 'Fine', targetId: 2, principalCentavos: 2800, paymentId: 'another-borrower' },
  ] })
  assert.equal((await other.detail(actor, 7)).summary.totalOutstanding, 28)
})

function replaceDatabase(report: Record<string, unknown>) {
  const state = { copyUpdate: null as unknown[] | null, reportUpdate: null as unknown[] | null, restoredAudit: false, commits: 0, rollbacks: 0 }
  const connection = {
    async beginTransaction() {}, async commit() { state.commits += 1 }, async rollback() { state.rollbacks += 1 }, release() {},
    async execute(sql: string, values: unknown[] = []) {
      if (sql.includes('SELECT user_id FROM accounts')) return [[{ user_id: 2 }]]
      if (sql.includes('FROM lost_book_reports l')) return [[{ lost_book_report_id: 3, transaction_id: 900, user_id: 7, report_status: 'Confirmed', charge_resolution: 'Awaiting Replacement', material_id: 100, physical_copy_id: 50, title: 'Clean Code', ...report }]]
      if (sql.startsWith('UPDATE physical_copies')) { state.copyUpdate = values; return [{ affectedRows: 1 }] }
      if (sql.startsWith('UPDATE lost_book_reports')) { state.reportUpdate = values; return [{ affectedRows: 1 }] }
      if (sql.includes('INSERT INTO inventory_audit_events') && sql.includes("'Restored'")) { state.restoredAudit = true; return [{ affectedRows: 1, insertId: 1 }] }
      return [{ affectedRows: 1 }]
    },
  }
  return { state, database: { getConnection: async () => connection, execute: connection.execute.bind(connection) } as unknown as Pool }
}

test('Replace copy puts the replacement on the shelf under the lost copy and closes the report', async () => {
  const { state, database } = replaceDatabase({})
  const result = await createClearanceService(database).replaceLostCopy({ role: 'Librarian', accountId: 20 }, 3)
  assert.deepEqual(result, { lostBookReportId: 3, chargeResolution: 'Replaced', physicalCopyId: 50 })
  assert.equal(state.restoredAudit, true)
  assert.deepEqual(state.copyUpdate, [50])
  assert.deepEqual(state.reportUpdate, [2, 3])
  assert.equal(state.commits, 1)
  const charged = replaceDatabase({ charge_resolution: 'Book Price' })
  await assert.rejects(createClearanceService(charged.database).replaceLostCopy({ role: 'Librarian', accountId: 20 }, 3), (error: { code?: string }) => error.code === 'LOST_BOOK_NOT_AWAITING_REPLACEMENT')
  await assert.rejects(createClearanceService(database).replaceLostCopy({ role: 'Staff', accountId: 20 } as never, 3))
})

test('a lost book waiting for its replacement copy keeps the student from being cleared', async () => {
  const student = { user_id: 7, school_id: 'S-7', full_name: 'Sample Student', course_or_strand: null, section: null, account_status: 'Active', active_loans: 0, unpaid_fines: 0, unpaid_replacement: 0, awaiting_replacement: 1 }
  const database = { async execute(sql: string) { return sql.includes('FROM users u') ? [[student]] : [[]] } } as unknown as Pool
  const [row] = await createClearanceService(database).exportRows({ role: 'Librarian', accountId: 1 } as never)
  assert.equal(row.computedStatus, 'Not Cleared')
  assert.match(row.reason, /1 lost book waiting for a replacement copy/)
})

function lostDecisionWithSettings(
  report: { title_price: string | null; current_quotation_id: number | null; current_quotation_amount: string | null },
  settings: { allow_replace_copy: boolean; allow_pay_book_price: boolean; allow_supplier_quotation_fallback: boolean; replacement_deadline_days?: number | null },
) {
  const connection = {
    async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
    async execute(sql: string) {
      if (sql.includes('SELECT user_id FROM accounts')) return [[{ user_id: 2 }]]
      if (sql.includes('FROM lost_book_settings')) {
        return [[{
          allow_replace_copy: settings.allow_replace_copy,
          allow_pay_book_price: settings.allow_pay_book_price,
          require_same_title_edition: true,
          replacement_deadline_days: settings.replacement_deadline_days ?? null,
          allow_supplier_quotation_fallback: settings.allow_supplier_quotation_fallback,
          borrower_instructions: null,
          version: 2,
          updated_at: '2026-12-08T01:00:00.000Z',
          updated_by_name: 'Head Librarian',
        }]]
      }
      if (sql.includes('FROM lost_book_reports l INNER JOIN borrow_transactions')) return [[{
        lost_book_report_id: 3, transaction_id: 900, user_id: 7, report_status: 'Pending', material_id: 100, physical_copy_id: 50, title: 'Clean Code', ...report,
      }]]
      return [{ affectedRows: 1 }]
    },
  }
  return { getConnection: async () => connection, execute: connection.execute.bind(connection) } as unknown as Pool
}

test('decideLost enforces lost_book_settings when Replace, Pay, or supplier quotation fallback is disabled', async () => {
  const noReplace = lostDecisionWithSettings(
    { title_price: '450.00', current_quotation_id: null, current_quotation_amount: null },
    { allow_replace_copy: false, allow_pay_book_price: true, allow_supplier_quotation_fallback: true },
  )
  await assert.rejects(
    createClearanceService(noReplace).decideLost({ role: 'Librarian', accountId: 20 }, 3, { status: 'Confirmed', resolution: 'Replace' }),
    (error: { status?: number; code?: string }) => error.status === 422 && error.code === 'LOST_BOOK_REPLACE_DISABLED',
  )

  const noPay = lostDecisionWithSettings(
    { title_price: '450.00', current_quotation_id: null, current_quotation_amount: null },
    { allow_replace_copy: true, allow_pay_book_price: false, allow_supplier_quotation_fallback: true },
  )
  await assert.rejects(
    createClearanceService(noPay).decideLost({ role: 'Librarian', accountId: 20 }, 3, { status: 'Confirmed', resolution: 'Pay', book_price: '450' }),
    (error: { status?: number; code?: string }) => error.status === 422 && error.code === 'LOST_BOOK_PAY_DISABLED',
  )

  const noQuotation = lostDecisionWithSettings(
    { title_price: null, current_quotation_id: 8, current_quotation_amount: '700.00' },
    { allow_replace_copy: true, allow_pay_book_price: true, allow_supplier_quotation_fallback: false },
  )
  await assert.rejects(
    createClearanceService(noQuotation).decideLost({ role: 'Librarian', accountId: 20 }, 3, { status: 'Confirmed', resolution: 'Pay' }),
    (error: { status?: number; code?: string }) => error.status === 422 && error.code === 'LOST_BOOK_QUOTATION_DISABLED',
  )
})

test('compute projects replacementDueAt for confirmed Awaiting Replacement lost books when replacementDeadlineDays is configured', async () => {
  const database = {
    async execute(sql: string) {
      if (sql.includes('FROM users u WHERE u.user_id = ?')) return [[{ user_id: 7, school_id: 'STI-7', full_name: 'Borrower', account_status: 'Active' }]]
      if (sql.includes('FROM lost_book_settings')) {
        return [[{
          allow_replace_copy: true,
          allow_pay_book_price: true,
          require_same_title_edition: true,
          replacement_deadline_days: 14,
          allow_supplier_quotation_fallback: true,
          borrower_instructions: null,
          version: 2,
          updated_at: '2026-12-08T01:00:00.000Z',
          updated_by_name: 'Head Librarian',
        }]]
      }
      if (sql.includes('FROM lost_book_reports l INNER JOIN borrow_transactions')) return [[{
        lost_book_report_id: 3, transaction_id: 900, report_status: 'Confirmed', replacement_charge: '0.00',
        charge_resolution: 'Awaiting Replacement', payment_status: 'Unpaid', title: 'Clean Code',
        reported_at: '2026-12-01T00:00:00.000Z', verified_at: '2026-12-02T00:00:00.000Z',
      }]]
      return [[]]
    },
  } as unknown as Pool
  const result = await createClearanceService(database).compute(7, false)
  assert.equal(result.lostBooks[0]?.replacementDeadlineDays, 14)
  assert.equal(result.lostBooks[0]?.replacementDueAt, '2026-12-16T00:00:00.000Z')
})
