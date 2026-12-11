import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { createCirculationService } from './circulation.service.ts'

import { borrowerEligibilityRows } from '../attendance/attendance-test-fixtures.ts'

const legacyPolicyRow = {
  borrowing_policy_version_id: 1, effective_on: '2000-01-01', student_max_active_books: 2, faculty_max_active_books: null,
  borrowing_days: 1, due_time_cutoff: '08:59:00', max_renewals: 1, renewal_extension_days: 1,
  student_max_active_reservations: 2, faculty_max_active_reservations: null,
  block_renewal_if_overdue: 1, block_renewal_if_unpaid_fines: 1, block_renewal_if_reserved: 1,
  long_overdue_after_days: null, change_reason: 'Legacy baseline', created_by_user_id: null, created_at: '2000-01-01',
}

test('cart reconciliation reads only the owner active loans and queue titles without writing',async()=>{
  let calls=0
  const database={execute:async(sql:string,args:unknown[])=>{
    calls++;assert.deepEqual(args,[7]);assert.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE)\b/)
    if(sql.includes('SELECT user_id FROM accounts'))return [[{user_id:7}]]
    if(sql.includes('FROM fines f'))return [[{fine_id:1,balance:'140.00'}]]
    if(sql.includes('FROM lost_book_reports l'))return [[]]
    assert.match(sql,/WHERE a.account_id=\?/)
    assert.match(sql,/transaction_status IN \('Pending','Borrowed','Overdue'\)/)
    assert.match(sql,/reservation_status IN \('pending','approved','ready_for_pickup'\)/)
    assert.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE)\b/)
    return [[{title_id:'12'},{title_id:20}]]
  }} as unknown as Pool
  assert.deepEqual(await createCirculationService(database).cartState(7),{activeTitleIds:[12,20],outstandingBalance:140})
  await assert.rejects(createCirculationService(database).cartState(0))
  assert.equal(calls,4)
})

function checkoutPool(role: 'Student' | 'Faculty', activeCount = 0, readyClaim: boolean | 'cart' = false, condition = 'Good', sameTitleActive = false, failNotice = false) {
  const state = { commits: 0, rollbacks: 0, borrowInserts: 0, queueCompactions: 0, notifications: 0, overrideInserts: 0, noticeCalls: [] as { sql: string; values: unknown[] }[] }
  const connection = {
    async beginTransaction() {}, async commit() { state.commits += 1 }, async rollback() { state.rollbacks += 1 }, release() {},
    async execute(sql: string, values: unknown[] = []) {
      if (sql.includes('SELECT cc.* FROM circulation_cases cc')) return [[]]
      const eligible = borrowerEligibilityRows(sql, role, 7)
      if (eligible) return [eligible]
      if (sql.includes('AS commitments')) return [[{ commitments: activeCount }]]
      if (sql.includes('FROM in_library_uses') || sql.includes('SELECT assigned_physical_copy_id FROM reservations')) return [[]]
      if (sql.includes('SELECT assigned_physical_copy_id,pickup_deadline,request_kind')) return [[{ assigned_physical_copy_id: 20, pickup_deadline: '2026-08-26 14:00:00', request_kind: 'Reservation' }]]
      if (sql.includes('SELECT r.user_id,r.request_kind,r.assigned_physical_copy_id')) return [[]]
      if (sql.includes('INSERT INTO book_request_events') || sql.includes('INTO book_request_email_deliveries')) return [{ insertId: 1, affectedRows: 1 }]
      if (sql.includes('FROM borrowing_policy_versions')) return [[legacyPolicyRow]]
      if (sql.includes('FROM borrowing_policy_material_rules')) return [[{ borrowing_policy_version_id: 1, material_type: 'Book', is_borrowable: 1 }, { borrowing_policy_version_id: 1, material_type: 'Thesis/Manuscript', is_borrowable: 0 }]]
      if (sql.includes('SELECT user_id FROM accounts')) return [[{ user_id: 2 }]]
      if (sql.includes('FROM users u INNER JOIN roles')) return [[{ user_id: 7, full_name: 'Test Borrower', institutional_id: 'STI-7', school_id: 'STI-7', role_name: role, account_status: 'Active' }]]
      if (sql.includes('FROM physical_copies pc INNER JOIN titles')) return [[{ physical_copy_id: 20, title_id: 10, material_id: 30, accession_number: 'ACC-20', barcode: 'BOOK-20', condition_status: condition, availability_status: 'Available', lifecycle_status: 'Active', title_status: 'Active', record_type: 'Book', title: 'Clean Code', material_type: 'Book' }]]
      if (sql.includes('SELECT transaction_id, user_id, transaction_status')) return [readyClaim ? [{ transaction_id: 54, user_id: 7, transaction_status: 'Pending', request_group_id: 'group-1', reservation_id: readyClaim === true ? 99 : null }] : []]
      if (sql.includes('FROM reservations') && sql.includes('queue_position ASC')) {
        return [readyClaim === true
          ? [{ reservation_id: 99, user_id: 7, queue_position: 1, reservation_status: 'ready_for_pickup', request_kind: 'Reservation' }]
          : []]
      }
      if (sql.includes('UNION ALL SELECT bt.transaction_id::text') || sql.includes("UNION ALL SELECT bt.transaction_id")) {
        return [sameTitleActive && !readyClaim ? [{ id: '71' }] : []]
      }
      if (sql.includes('SELECT queue_position FROM reservations')) return [[{ queue_position: 1 }]]
      if (sql.includes('COUNT(DISTINCT activity.title_id)')) {
        return [[{ active_count: activeCount, target_already_active: sameTitleActive || readyClaim ? 1 : 0 }]]
      }
      if (sql.includes("transaction_status IN ('Borrowed','Overdue')")) return [[{ active_count: 0 }]]
      if (sql.includes('FROM library_closed_days')) return [[]]
      if (sql.includes('INSERT INTO borrow_transactions')) { state.borrowInserts += 1; return [{ insertId: 55, affectedRows: 1 }] }
      if (sql.includes('INSERT INTO circulation_override_events')) { state.overrideInserts += 1; return [{ insertId: 1, affectedRows: 1 }] }
      if (sql.includes('UPDATE borrow_transactions')) return [{ affectedRows: 1 }]
      if (sql.includes("UPDATE reservations SET reservation_status = 'claimed'")) return [{ affectedRows: 1 }]
      if (sql.includes('UPDATE reservations SET queue_position')) { state.queueCompactions += 1; return [{ affectedRows: 1 }] }
      if (sql.includes('INTO notifications') || sql.includes('INSERT INTO admin_notifications')) {
        if (sql.includes('INTO notifications') && !sql.includes('admin_notifications')) { if (failNotice) throw new Error('notice insert failed'); state.noticeCalls.push({ sql, values }) }
        state.notifications += 1; return [{ insertId: 1, affectedRows: 1 }] }
      if (sql.includes('UPDATE physical_copies') || sql.includes('UPDATE materials')) return [{ affectedRows: 1 }]
      throw new Error(`Unexpected SQL: ${sql}`)
    },
  }
  return { state, database: { getConnection: async () => connection, execute: connection.execute.bind(connection) } as unknown as Pool }
}

test('student checkout at the combined two-item cap rolls back before inserting', async () => {
  const { state, database } = checkoutPool('Student', 2)
  await assert.rejects(createCirculationService(database).confirmCheckout(1, { barcode: 'book-20', school_id: 'sti-7' }), (error: unknown) => {
    assert.ok(error instanceof HttpError); assert.equal(error.status, 422); assert.equal(error.code, 'STUDENT_BORROW_LIMIT_REACHED'); return true
  })
  assert.equal(state.borrowInserts, 0); assert.equal(state.commits, 0); assert.equal(state.rollbacks, 1)
})

test('faculty checkout bypasses the cap and commits synchronized availability and alerts', async () => {
  const { state, database } = checkoutPool('Faculty', 12)
  const result = await createCirculationService(database, () => new Date(2026, 7, 24, 14, 0)).confirmCheckout(1, { barcode: 'book-20', school_id: 'sti-7' })
  assert.equal(result.transactionId, 55); assert.equal(new Date(result.dueAt).getTime() - new Date(2026, 7, 24, 14, 0).getTime(), 86_400_000)
  assert.equal(state.borrowInserts, 1); assert.equal(state.notifications, 2); assert.equal(state.commits, 1); assert.equal(state.rollbacks, 0)
})

const borrowNotice = (state: { noticeCalls: { sql: string; values: unknown[] }[] }) => state.noticeCalls.filter(c => c.values[1] === 'Borrow confirmed')

test('checkout saves Borrow confirmed with source, student link and a per-loan key', async () => {
  const { state, database } = checkoutPool('Student')
  await createCirculationService(database, () => new Date(2026, 7, 24, 14, 0)).confirmCheckout(1, { barcode: 'book-20', school_id: 'sti-7' })
  const [notice, ...rest] = borrowNotice(state)
  assert.equal(rest.length, 0)
  assert.equal(String(notice.values[2]).startsWith('Clean Code is due '), true)
  assert.deepEqual([...notice.values.slice(0, 2), ...notice.values.slice(3)], [7, 'Borrow confirmed', 'Due Date', 'Borrow Transaction', 55, '/student/my-books', 'Normal', 'loan:55:borrowed'])
})

test('a faculty checkout links Borrow confirmed to the faculty My Books page', async () => {
  const { state, database } = checkoutPool('Faculty', 12)
  await createCirculationService(database, () => new Date(2026, 7, 24, 14, 0)).confirmCheckout(1, { barcode: 'book-20', school_id: 'sti-7' })
  assert.equal(borrowNotice(state)[0].values[6], '/faculty/my-books')
})

test('fulfilling a pending claim keys Borrow confirmed to the claimed loan', async () => {
  const { state, database } = checkoutPool('Student', 1, true)
  await createCirculationService(database, () => new Date(2026, 7, 24, 14, 0)).fulfillClaim({ accountId: 1, role: 'Librarian' }, { barcode: 'book-20', school_id: 'sti-7' })
  const [notice] = borrowNotice(state)
  assert.equal(notice.values[5], 54)
  assert.equal(notice.values[8], 'loan:54:borrowed')
})

test('a failing Borrow confirmed insert rolls the checkout back', async () => {
  const { state, database } = checkoutPool('Student', 0, false, 'Good', false, true)
  await assert.rejects(createCirculationService(database, () => new Date(2026, 7, 24, 14, 0)).confirmCheckout(1, { barcode: 'book-20', school_id: 'sti-7' }), /notice insert failed/)
  assert.equal(state.commits, 0); assert.equal(state.rollbacks, 1)
})

test('Borrow confirmed parameters never carry a person name', async () => {
  const { state, database } = checkoutPool('Student')
  await createCirculationService(database, () => new Date(2026, 7, 24, 14, 0)).confirmCheckout(1, { barcode: 'book-20', school_id: 'sti-7' })
  assert.doesNotMatch(JSON.stringify(state.noticeCalls.map(c => c.values)), /Test Borrower/)
})

test('damaged copies require assessment before checkout', async () => {
  const { state, database } = checkoutPool('Student', 0, false, 'Damaged')
  await assert.rejects(createCirculationService(database).confirmCheckout(1, { barcode: 'book-20', school_id: 'sti-7' }), { code: 'CIRCULATION_COPY_UNAVAILABLE' })
  assert.equal(state.rollbacks, 1)
  assert.equal(state.borrowInserts, 0)
})

test('preflight performs no database writes', async () => {
  const { state, database } = checkoutPool('Student', 0)
  const result = await createCirculationService(database).preflightCheckout(1, { barcode: 'book-20', school_id: 'sti-7', flow: 'walk_in' })
  assert.equal(result.decision, 'ready')
  assert.equal(state.borrowInserts, 0)
  assert.equal(state.commits, 0)
  assert.equal(state.overrideInserts, 0)
})

test('desk walk-in rejects a title the borrower already holds on loan or request', async () => {
  const { state, database } = checkoutPool('Student', 1, false, 'Good', true)
  await assert.rejects(
    createCirculationService(database).confirmCheckout(1, { barcode: 'book-20', school_id: 'sti-7' }),
    (error: unknown) => {
      assert.ok(error instanceof HttpError)
      assert.equal(error.status, 422)
      assert.equal(error.code, 'BOOK_ALREADY_IN_ACCOUNT')
      assert.match(error.message, /already have this title/i)
      return true
    },
  )
  assert.equal(state.borrowInserts, 0)
  assert.equal(state.commits, 0)
  assert.equal(state.rollbacks, 1)
})

test('physical desk fulfillment activates only the matching ready reservation claim', async () => {
  const { state, database } = checkoutPool('Student', 1, true)
  const result = await createCirculationService(database, () => new Date(2026, 7, 24, 14, 0))
    .fulfillClaim({ accountId: 1, role: 'Librarian' }, { barcode: 'book-20', school_id: 'sti-7' })
  assert.equal(result.transactionId, 54)
  assert.equal(result.status, 'Borrowed')
  assert.equal(state.borrowInserts, 0)
  assert.equal(state.commits, 1)
})

test('physical desk fulfillment accepts an online-cart pending claim without a reservation link', async () => {
  const { state, database } = checkoutPool('Student', 1, 'cart')
  const result = await createCirculationService(database, () => new Date(2026, 7, 24, 14, 0))
    .fulfillClaim({ accountId: 1, role: 'Librarian' }, { barcode: 'book-20', school_id: 'sti-7' })
  assert.equal(result.transactionId, 54)
  assert.equal(result.status, 'Borrowed')
  assert.equal(state.commits, 1)
})

test('return assigns the copy to the first waiting reservation atomically', async () => {
  const state = { commits: 0, rollbacks: 0, readyUpdates: 0, reservedUpdates: 0 }
  const connection = {
    async beginTransaction() {}, async commit() { state.commits += 1 }, async rollback() { state.rollbacks += 1 }, release() {},
    async execute(sql: string) {
      if (sql.includes('SELECT cc.* FROM circulation_cases cc')) return [[]]
      if (sql.includes('SELECT user_id FROM accounts')) return [[{ user_id: 2 }]]
      const eligible = borrowerEligibilityRows(sql, 'Faculty', 11)
      if (eligible) return [eligible]
      if (sql.includes('SELECT pc.*,t.title')) return [[{ physical_copy_id: 20, material_id: 30, title: 'Clean Code', barcode: 'BOOK-20' }]]
      if (sql.includes('SELECT * FROM reservations WHERE book_title_id=')) return [[{ reservation_id: 99, user_id: 11, queue_position: 1 }]]
      if (sql.includes('SELECT is_borrowable')) return [[{ is_borrowable: true }]]
      if (sql.includes('FROM borrowing_policy_versions')) return [[legacyPolicyRow]]
      if (sql.includes('SELECT availability_status FROM physical_copies')) return [[{ availability_status: 'Reserved' }]]
      if (sql.includes('SELECT reservation_id FROM reservations WHERE assigned_physical_copy_id=')) return [[{ reservation_id: 99 }]]
      if (sql.includes('SELECT r.user_id,r.request_kind,r.assigned_physical_copy_id')) return [[]]
      if (sql.includes('INSERT INTO book_request_events')) return [{ insertId: 1, affectedRows: 1 }]
      if (sql.startsWith('UPDATE physical_copies') || sql.startsWith('UPDATE materials')) {
        if (sql.includes("availability_status='Reserved'")) state.reservedUpdates += 1
        return [{ affectedRows: 1 }]
      }
      if (sql.includes('FROM borrow_transactions bt')) return [[{ transaction_id: 8, user_id: 7, material_id: 30, physical_copy_id: 20, due_at: null, transaction_status: 'Borrowed', title_id: 10, accession_number: 'ACC-20', title: 'Clean Code' }]]
      if (sql.startsWith("UPDATE borrow_transactions")) return [{ affectedRows: 1 }]
      if (sql.includes('SELECT reservation_id, user_id, queue_position')) return [[{ reservation_id: 99, user_id: 11, queue_position: 1 }]]
      if (sql.includes("reservation_status='approved'")) { state.readyUpdates += 1; return [{ affectedRows: 1 }] }
      if (sql.includes('INSERT INTO borrow_transactions')) return [{ insertId: 91, affectedRows: 1 }]
      if (sql.includes("availability_status = 'Reserved'")) { state.reservedUpdates += 1; return [{ affectedRows: 1 }] }
      if (sql.includes('INSERT INTO notifications') || sql.includes('INSERT INTO admin_notifications')) return [{ insertId: 1, affectedRows: 1 }]
      throw new Error(`Unexpected SQL: ${sql}`)
    },
  }
  const result = await createCirculationService({ getConnection: async () => connection, execute: connection.execute.bind(connection) } as unknown as Pool).returnBook(1, 8)
  assert.equal(result.nextReservationId, 99); assert.equal(result.copyAvailability, 'Reserved')
  assert.equal(result.fineBreakdown, null); assert.equal(result.fineAmount, null)
  assert.equal(state.readyUpdates, 1); assert.equal(state.reservedUpdates, 2); assert.equal(state.commits, 1); assert.equal(state.rollbacks, 0)
})

test('librarian cancellation releases a pending physical copy and commits the audit event', async () => {
  const state = { commits: 0, rollbacks: 0, transactionStatus: '', copyStatus: '', materialStatus: '', notifications: 0 }
  const connection = {
    async beginTransaction() {}, async commit() { state.commits += 1 }, async rollback() { state.rollbacks += 1 }, release() {},
    async execute(sql: string, values: unknown[] = []) {
      if (sql.includes('SELECT reservation_id FROM borrow_transactions WHERE transaction_id=')) return [[]]
      if (sql.includes('SELECT user_id FROM accounts')) return [[{ user_id: 99 }]]
      if (sql.includes('FROM borrow_transactions bt') && sql.includes('COALESCE(t.title')) return [[{
        transaction_id: 41, user_id: 7, material_id: 30, physical_copy_id: 20,
        transaction_status: 'Pending', title_id: 10, condition_status: 'Good', lifecycle_status: 'Active', title: 'Clean Code',
      }]]
      if (sql.includes('FROM reservations')) return [[]]
      if (sql.startsWith('UPDATE borrow_transactions')) { state.transactionStatus = String(values[0]); return [{ affectedRows: 1 }] }
      if (sql.startsWith('UPDATE physical_copies')) { state.copyStatus = String(values[0]); return [{ affectedRows: 1 }] }
      if (sql.startsWith('UPDATE materials')) { state.materialStatus = String(values[0]); return [{ affectedRows: 1 }] }
      if (sql.includes('INSERT INTO admin_notifications')) { state.notifications += 1; return [{ insertId: 1 }] }
      throw new Error(`Unexpected SQL: ${sql}`)
    },
  }
  const result = await createCirculationService({ getConnection: async () => connection, execute: connection.execute.bind(connection) } as unknown as Pool, () => new Date('2026-08-24T10:00:00+08:00'))
    .cancelRequest({ accountId: 3, role: 'Librarian' }, 41, { reason: 'Student cancelled verbally.' })
  assert.equal(result.status, 'Cancelled')
  assert.equal(result.copyAvailability, 'Available')
  assert.equal(state.copyStatus, 'Available'); assert.equal(state.materialStatus, 'Available')
  assert.equal(state.notifications, 1); assert.equal(state.commits, 1); assert.equal(state.rollbacks, 0)
})

test('student owner can cancel their pending request while another student is forbidden', async () => {
  function databaseFor(actorUserId: number) {
    const state = { commits: 0, rollbacks: 0 }
    const connection = {
      async beginTransaction() {}, async commit() { state.commits += 1 }, async rollback() { state.rollbacks += 1 }, release() {},
      async execute(sql: string) {
        if (sql.includes('SELECT reservation_id FROM borrow_transactions WHERE transaction_id=')) return [[]]
        if (sql.includes('SELECT user_id FROM accounts')) return [[{ user_id: actorUserId }]]
        if (sql.includes('FROM borrow_transactions bt') && sql.includes('COALESCE(t.title')) return [[{
          transaction_id: 42, user_id: 7, material_id: 31, physical_copy_id: 21,
          transaction_status: 'Pending', title_id: 11, condition_status: 'Good', lifecycle_status: 'Active', title: 'Networks',
        }]]
        if (sql.includes('FROM reservations')) return [[]]
        if (sql.startsWith('UPDATE ') || sql.includes('INSERT INTO admin_notifications')) return [{ affectedRows: 1 }]
        throw new Error(`Unexpected SQL: ${sql}`)
      },
    }
    return { state, database: { getConnection: async () => connection, execute: connection.execute.bind(connection) } as unknown as Pool }
  }

  const owner = databaseFor(7)
  const result = await createCirculationService(owner.database).cancelRequest({ accountId: 7, role: 'Student' }, 42, {})
  assert.equal(result.status, 'Cancelled'); assert.equal(owner.state.commits, 1)

  const stranger = databaseFor(8)
  await assert.rejects(
    createCirculationService(stranger.database).cancelRequest({ accountId: 8, role: 'Student' }, 42, {}),
    (error: unknown) => error instanceof HttpError && error.status === 403 && error.code === 'BORROW_REQUEST_NOT_OWNED',
  )
  assert.equal(stranger.state.commits, 0); assert.equal(stranger.state.rollbacks, 1)
})

test('borrowing history exposes the normalized title cover path', async () => {
  const database = {
    async execute(sql: string) {
      if (sql.includes('FROM borrowing_policy_versions')) return [[legacyPolicyRow]]
      if (sql.includes('FROM borrowing_policy_material_rules')) {
        return [[{ borrowing_policy_version_id: 1, material_type: 'Book', is_borrowable: 1 }, { borrowing_policy_version_id: 1, material_type: 'Thesis/Manuscript', is_borrowable: 0 }]]
      }
      if (sql.includes('SELECT user_id, role FROM accounts')) return [[{ user_id: 7, role: 'Student' }]]
      if (sql.includes('FROM borrow_transactions bt INNER JOIN materials')) return [[{
        transaction_id: 41, title_id: 9, title: 'Clean Code', author: 'Robert C. Martin',
        cover_image_path: '/api/assets/covers/clean-code.png', accession_number: 'ACC-9', barcode: 'BOOK-9',
        borrowed_at: null, due_at: null, returned_at: null, transaction_status: 'Pending',
      }]]
      if (sql.includes('COUNT(*) AS total FROM reservations')) return [[{ total: 0 }]]
      if (sql.includes('COUNT(*) AS total FROM borrow_transactions')) return [[{ total: 1 }]]
      if (sql.includes('AS active_loans')) return [[{ active_loans: 1, active_reservations: 0, next_due_at: null }]]
      if (sql.includes('FROM circulation_cases')) { assert.match(sql, /borrower_user_id = \?/); return [[{ case_id: 5, transaction_id: 41, status: 'Open', opened_at: '2026-11-12' }]] }
      throw new Error(`Unexpected SQL: ${sql}`)
    },
  } as unknown as Pool

  const result = await createCirculationService(database).history(1, { page: 1, limit: 25 })
  assert.equal(result.items[0].coverImagePath, '/api/assets/covers/clean-code.png')
  assert.equal(result.items[0].caseSummary?.status, 'Open')
  assert.equal(result.items[0].caseSummary?.caseType, 'Damage')
  assert.equal(result.summary.loanLimit, 2)
  assert.equal(result.summary.dueCutoffLabel, 'See the exact due date and time for each loan')
})

test('monitor derives Lost and Reported lost statuses from lost timestamps instead of Borrowed', async () => {
  let monitorSql = ''
  const database = {
    async execute(sql: string) {
      if (sql.includes('FROM borrowing_policy_versions')) return [[legacyPolicyRow]]
      if (sql.includes('FROM borrowing_policy_material_rules')) {
        return [[{ borrowing_policy_version_id: 1, material_type: 'Book', is_borrowable: 1 }]]
      }
      if (sql.includes('SELECT bt.transaction_id, bt.reservation_id')) {
        monitorSql = sql
        return [[
          {
            transaction_id: 13, reservation_id: null, user_id: 7, account_id: 7,
            full_name: 'Student A', school_id: '9990000101', role_name: 'Student',
            user_account_status: 'Active', normalized_account_status: 'Active',
            title: 'The Hobbit', accession_number: 'ACC-428', barcode: 'TEST-BOOK-428',
            requested_at: '2026-12-09T09:45:00', borrowed_at: '2026-12-09T09:45:00',
            due_at: '2027-02-10T09:45:00', initial_due_at: '2027-02-10T09:45:00', returned_at: null,
            due_at_utc: '2027-02-10T09:45:00Z', renewal_count: 0, material_type: 'Book',
            condition_status: 'Lost', copy_lifecycle_status: 'Active', title_lifecycle_status: 'Active',
            waiting_renewals: 0, blocking_fines: 0, blocking_lost_charges: 0, blocking_lost_reports: 1,
            transaction_status: 'Lost',
          },
          {
            transaction_id: 14, reservation_id: null, user_id: 8, account_id: 8,
            full_name: 'Student B', school_id: '9990000102', role_name: 'Student',
            user_account_status: 'Active', normalized_account_status: 'Active',
            title: 'Dune', accession_number: 'ACC-429', barcode: 'TEST-BOOK-429',
            requested_at: '2026-12-09T09:45:00', borrowed_at: '2026-12-09T09:45:00',
            due_at: '2027-02-10T09:45:00', initial_due_at: '2027-02-10T09:45:00', returned_at: null,
            due_at_utc: '2027-02-10T09:45:00Z', renewal_count: 0, material_type: 'Book',
            condition_status: 'Good', copy_lifecycle_status: 'Active', title_lifecycle_status: 'Active',
            waiting_renewals: 0, blocking_fines: 0, blocking_lost_charges: 0, blocking_lost_reports: 1,
            transaction_status: 'Reported lost',
          },
        ]]
      }
      if (sql.includes('AS pending_claims')) return [[{ pending_claims: 0, active_loans: 0, overdue_loans: 0, returned_today: 0, due_today: 0 }]]
      if (sql.includes('COUNT(*) AS total FROM borrow_transactions')) return [[{ total: 2 }]]
      if (sql.includes('FROM reservations r JOIN users u')) return [[]]
      if (sql.includes('FROM renewal_requests')) return [[]]
      throw new Error(`Unexpected SQL: ${sql}`)
    },
  } as unknown as Pool

  const result = await createCirculationService(database).monitor({ page: 1, limit: 25 })
  assert.match(monitorSql, /bt\.lost_confirmed_at IS NOT NULL/)
  assert.match(monitorSql, /bt\.reported_lost_at IS NOT NULL/)
  assert.equal(result.items[0].status, 'Lost')
  assert.equal(result.items[0].canRequestRenewal, false)
  assert.equal(result.items[1].status, 'Reported lost')
  assert.equal(result.items[1].canRequestRenewal, false)
})
