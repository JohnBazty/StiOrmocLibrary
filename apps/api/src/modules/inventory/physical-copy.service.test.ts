import assert from 'node:assert/strict'
import test from 'node:test'
import { addCopiesToTitle, bulkRemovePhysicalCopies } from './physical-copy.service.ts'

const actor = { userId: 7, label: 'Head Librarian' }

function makeMockDb(handler: (sql: string, params: unknown[]) => unknown) {
  let committed = false
  let rolledBack = false
  const connection = {
    async beginTransaction() {},
    async commit() { committed = true },
    async rollback() { rolledBack = true },
    release() {},
    async execute(sql: string, params: unknown[] = []) {
      return [handler(sql, params)]
    },
  }
  return {
    db: { getConnection: async () => connection } as never,
    state: () => ({ committed, rolledBack }),
  }
}

test('addCopiesToTitle generates sequential barcodes and accessions for an active book title', async () => {
  let nextInsertId = 100
  const insertedAccessions: string[] = []
  const { db, state } = makeMockDb((sql, params) => {
    if (sql.includes('pg_advisory_xact_lock')) return []
    if (sql.includes('FROM titles t')) {
      return [{ title_id: 5, category_id: null, record_type: 'Book', title: 'Clean Code', isbn: '9780132350884', publication_year: 2008, lifecycle_status: 'Active', author_name: 'Robert C. Martin' }]
    }
    if (sql.includes('INSERT INTO barcode_sequences')) return { affectedRows: 1 }
    if (sql.includes('SELECT last_value FROM barcode_sequences')) return [{ last_value: 20 }]
    if (sql.includes('UPDATE barcode_sequences')) return { affectedRows: 1 }
    if (sql.includes('INSERT INTO materials')) return { insertId: ++nextInsertId }
    if (sql.includes('INSERT INTO physical_copies')) {
      insertedAccessions.push(String(params[3]))
      return { insertId: ++nextInsertId }
    }
    return []
  })

  const result = await addCopiesToTitle(db, 5, { quantity: 2 }, () => new Date('2026-11-28T00:00:00Z'))
  assert.equal(state().committed, true)
  assert.equal(result.addedCount, 2)
  assert.deepEqual(insertedAccessions, ['STI-ACC-2026-000021', 'STI-ACC-2026-000022'])
})

test('bulkRemovePhysicalCopies blocks active loans/reservations with ACTIVE_CIRCULATION_LOCK', async () => {
  const { db, state } = makeMockDb((sql) => {
    if (sql.includes('FROM physical_copies')) {
      return [
        { physical_copy_id: 1, material_id: 11, barcode: 'BC1', accession_number: 'STI-ACC-2026-000001', availability_status: 'Borrowed', lifecycle_status: 'Active' },
        { physical_copy_id: 2, material_id: 12, barcode: 'BC2', accession_number: 'STI-ACC-2026-000002', availability_status: 'Available', lifecycle_status: 'Active' },
      ]
    }
    return []
  })

  await assert.rejects(
    () => bulkRemovePhysicalCopies(db, { copyIds: [1, 2] }, actor),
    (error: { status?: number; code?: string; message?: string }) =>
      error.status === 422
      && error.code === 'ACTIVE_CIRCULATION_LOCK'
      && Boolean(error.message?.includes('STI-ACC-2026-000001')),
  )
  assert.equal(state().rolledBack, true)
})

test('bulkRemovePhysicalCopies archives copies with history and deletes never-used copies', async () => {
  const archivedCopies: number[] = []
  const deletedCopies: number[] = []
  const { db, state } = makeMockDb((sql, params) => {
    if (sql.includes('SELECT physical_copy_id')) {
      return [
        { physical_copy_id: 10, material_id: 110, barcode: 'BC10', accession_number: 'STI-ACC-2026-000010', availability_status: 'Available', lifecycle_status: 'Active' },
        { physical_copy_id: 11, material_id: 111, barcode: 'BC11', accession_number: 'STI-ACC-2026-000011', availability_status: 'Available', lifecycle_status: 'Active' },
      ]
    }
    if (sql.includes("transaction_status IN ('Pending', 'Borrowed', 'Overdue')")) return []
    if (sql.includes("reservation_status IN ('Pending', 'Ready', 'Active', 'Queued')")) return []
    if (sql.includes('FROM borrow_transactions WHERE material_id = ? LIMIT 1')) {
      return params[0] === 110 ? [{ transaction_id: 99 }] : []
    }
    if (sql.includes('UPDATE physical_copies')) {
      archivedCopies.push(Number(params[1]))
      return { affectedRows: 1 }
    }
    if (sql.includes('DELETE FROM physical_copies')) {
      deletedCopies.push(Number(params[0]))
      return { affectedRows: 1 }
    }
    return []
  })

  const result = await bulkRemovePhysicalCopies(db, { copyIds: [10, 11] }, actor)
  assert.equal(state().committed, true)
  assert.deepEqual(result.archivedIds, [10])
  assert.deepEqual(result.deletedIds, [11])
  assert.deepEqual(archivedCopies, [10])
  assert.deepEqual(deletedCopies, [11])
})
