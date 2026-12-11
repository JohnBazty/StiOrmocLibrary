import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from '../../config/db.js'
import { escalateOverdueTransactions, overdueCharge } from './circulation-overdue.service.ts'

test('overdue fee adds opening-hour charges on both dates to the daily charge', () => {
  const due = new Date('2026-08-24T08:59:00+08:00')
  assert.deepEqual(overdueCharge(due, new Date('2026-08-24T10:01:00+08:00')), { amount: 4, units: 2, rate: 2, basis: 'Hourly' })
  assert.deepEqual(overdueCharge(due, new Date('2026-08-25T09:00:00+08:00')), { amount: 30, units: 1, rate: 10, basis: 'Daily' })
})

test('overdue escalation atomically updates loan, fine, notification, and clearance', async () => {
  const state = { committed: 0, rolledBack: 0, overdue: 0, fine: 0, notification: 0, clearance: 0 }
  const connection = {
    async beginTransaction() {}, async commit() { state.committed += 1 }, async rollback() { state.rolledBack += 1 }, release() {},
    async execute(sql: string) {
      if (sql.includes('FROM borrow_transactions bt') && sql.includes('FOR UPDATE')) return [[{ transaction_id: 8, user_id: 4, due_at: new Date(2026, 7, 24, 8, 59), title: 'Networks' }]]
      if (sql.includes('FROM fine_policy_versions')) return [[{ hourly_rate: 2, daily_rate: 10, maximum_penalty: 500 }]]
      if (sql.includes('FROM library_operating_schedule')) return [[1,2,3,4,5,6].map((day_of_week)=>({day_of_week,is_open:1}))]
      if (sql.includes('FROM library_closed_days')) return [[]]
      if (sql.startsWith('UPDATE borrow_transactions')) { state.overdue += 1; return [{ affectedRows: 1 }] }
      if (sql.includes('INSERT INTO admin_notifications')) { state.notification += 1; return [{ affectedRows: 1 }] }
      if (sql.includes('INSERT INTO fines')) { state.fine += 1; return [{ affectedRows: 1 }] }
      if (sql.includes('INSERT INTO clearance_statuses')) { state.clearance += 1; return [{ affectedRows: 1 }] }
      throw new Error(`Unexpected SQL: ${sql}`)
    },
  }
  const result = await escalateOverdueTransactions({ getConnection: async () => connection } as unknown as Pool, new Date(2026, 7, 24, 10, 0))
  assert.deepEqual(result, { evaluatedCount: 1, newlyOverdue: 1, longOverdueCasesOpened:0, nextCursor: null })
  assert.deepEqual(state, { committed: 1, rolledBack: 0, overdue: 1, fine: 1, notification: 1, clearance: 1 })
})

function scanConnection(rows: Array<Record<string, unknown>>, seen: Array<{ sql: string; values: unknown[] }>) {
  return {
    async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
    async execute(sql: string, values: unknown[] = []) {
      if (sql.includes('FROM borrow_transactions bt') && sql.includes('FOR UPDATE')) { seen.push({ sql, values }); return [rows] }
      if (sql.includes('FROM fine_policy_versions')) return [[{ hourly_rate: 2, daily_rate: 10, maximum_penalty: 500 }]]
      if (sql.includes('FROM library_operating_schedule')) return [[1, 2, 3, 4, 5, 6].map((day_of_week) => ({ day_of_week, is_open: 1 }))]
      if (sql.includes('FROM library_closed_days')) return [[]]
      return [{ affectedRows: 0 }]
    },
  }
}

test('D5: the overdue scan continues after the cursor and returns the next one when the batch is full', async () => {
  const seen: Array<{ sql: string; values: unknown[] }> = []
  const rows = [1, 2].map((id) => ({ transaction_id: id, user_id: 4, due_at: new Date(2026, 7, 24, 8, 59), due_at_key: `2026-08-24 08:59:0${id}`, title: 'Networks' }))
  const pool = { getConnection: async () => scanConnection(rows, seen) } as unknown as Pool
  const full = await escalateOverdueTransactions(pool, new Date(2026, 7, 24, 10, 0), 2, { dueAt: '2026-08-24 08:00:00', transactionId: 9 })
  assert.deepEqual(full.nextCursor, { dueAt: '2026-08-24 08:59:02', transactionId: 2 })
  assert.match(seen[0].sql, /\(bt\.due_at, bt\.transaction_id\) > \(\?::timestamp, \?::bigint\)/)
  assert.match(seen[0].sql, /ORDER BY bt\.due_at ASC, bt\.transaction_id ASC LIMIT 2/)
  assert.deepEqual(seen[0].values.slice(1), ['2026-08-24 08:00:00', 9])
  const short = await escalateOverdueTransactions(pool, new Date(2026, 7, 24, 10, 0), 3, full.nextCursor)
  assert.equal(short.nextCursor, null, 'a short batch ends the pass, so the next run starts from the oldest loan')
  const first = await escalateOverdueTransactions(pool, new Date(2026, 7, 24, 10, 0), 2)
  assert.doesNotMatch(seen[2].sql, /::bigint/, 'no cursor scans from the oldest loan')
  assert.equal(seen[2].values.length, 1)
  assert.equal(first.evaluatedCount, 2)
})

for(const threshold of [3,4])test('long-overdue threshold '+threshold+' counts open days, skipping Sunday and a closure',async()=>{
 let cases=0,commits=0;const sqls:string[]=[]
 const connection={async beginTransaction(){},async commit(){commits++},async rollback(){},release(){},async execute(sql:string):Promise<any>{
  sqls.push(sql)
  if(sql.includes('FROM borrow_transactions bt')&&sql.includes('FOR UPDATE'))return [[{transaction_id:8,user_id:4,physical_copy_id:50,borrowing_policy_version_id:1,long_overdue_after_days:threshold,due_at:new Date('2026-11-06T15:17:00+08:00'),title:'QA overdue title'}]]
  if(sql.includes('FROM fine_policy_versions'))return [[{hourly_rate:2,daily_rate:10,maximum_penalty:500}]]
  if(sql.includes('FROM library_operating_schedule'))return [[1,2,3,4,5,6].map(day_of_week=>({day_of_week,is_open:true}))]
  if(sql.includes('FROM library_closed_days'))return [[{closed_date:'2026-11-09'}]]
  if(sql.includes('INSERT INTO circulation_cases')){cases++;return [{insertId:3,affectedRows:1}]}
  return [{affectedRows:0,insertId:1}]
 }}
 const result=await escalateOverdueTransactions({getConnection:async()=>connection} as unknown as Pool,new Date('2026-11-11T15:17:00+08:00'))
 assert.equal(cases,threshold===3?1:0);assert.equal(result.longOverdueCasesOpened,cases);assert.equal(commits,1)
 assert.equal(sqls.some(sql=>sql.includes('INSERT INTO lost_book_reports')),false)
})

test('each overdue loan keeps the fine rule in force on its due date', async () => {
  const fines: unknown[][] = []
  const connection = {
    async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
    async execute(sql: string, values: unknown[] = []) {
      if (sql.includes('FROM borrow_transactions bt') && sql.includes('FOR UPDATE')) return [[
        { transaction_id: 1, user_id: 4, due_at: new Date('2026-08-24T08:59:00+08:00'), due_at_key: 'a', title: 'Before the change' },
        { transaction_id: 2, user_id: 4, due_at: new Date('2026-08-25T08:59:00+08:00'), due_at_key: 'b', title: 'After the change' },
      ]]
      if (sql.includes('FROM fine_policy_versions')) return [[
        { hourly_rate: 5, daily_rate: 20, maximum_penalty: 500, effective_from: new Date('2026-08-24T12:00:00+08:00') },
        { hourly_rate: 2, daily_rate: 10, maximum_penalty: 500, effective_from: new Date('2026-01-01T00:00:00+08:00') },
      ]]
      if (sql.includes('FROM library_operating_schedule')) return [[1, 2, 3, 4, 5, 6].map((day_of_week) => ({ day_of_week, is_open: 1 }))]
      if (sql.includes('FROM library_closed_days')) return [[]]
      if (sql.includes('INSERT INTO fines')) fines.push(values)
      return [{ affectedRows: 0 }]
    },
  }
  await escalateOverdueTransactions({ getConnection: async () => connection } as unknown as Pool, new Date('2026-08-26T10:00:00+08:00'))
  assert.deepEqual(fines.map((values) => [values[0], values[2], values[5]]), [[1, 60, 10], [2, 75, 20]])
})

test('a faculty loan still turns Overdue but never gets an overdue fine', async () => {
  const state = { overdue: 0, fine: 0 }
  const connection = {
    async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
    async execute(sql: string) {
      if (sql.includes('FROM borrow_transactions bt') && sql.includes('FOR UPDATE')) return [[{ transaction_id: 9, user_id: 5, borrower_role: 'Faculty', due_at: new Date(2026, 7, 24, 8, 59), title: 'Networks' }]]
      if (sql.includes('FROM fine_policy_versions')) return [[{ hourly_rate: 2, daily_rate: 10, maximum_penalty: 500 }]]
      if (sql.includes('FROM library_operating_schedule')) return [[1,2,3,4,5,6].map((day_of_week)=>({day_of_week,is_open:1}))]
      if (sql.includes('FROM library_closed_days')) return [[]]
      if (sql.startsWith('UPDATE borrow_transactions')) { state.overdue += 1; return [{ affectedRows: 1 }] }
      if (sql.includes('INSERT INTO fines')) { state.fine += 1; return [{ affectedRows: 1 }] }
      return [{ affectedRows: 1 }]
    },
  }
  await escalateOverdueTransactions({ getConnection: async () => connection } as unknown as Pool, new Date(2026, 7, 26, 10, 0))
  assert.deepEqual(state, { overdue: 1, fine: 0 })
})
