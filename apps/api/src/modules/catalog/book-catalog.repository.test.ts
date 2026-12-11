import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import type { Pool } from '../../config/db.js'
import { toPgPlaceholders } from '../../config/sql.js'
import { buildBookCatalogQuery, queryBookCopyDetails, queryViewerActiveBookCount } from './book-catalog.repository.ts'
import { parseBookCatalogFilters } from './book-catalog.validation.ts'

test('book catalog query combines prepared title, author, ISBN, category, and year filters', () => {
  const filters = parseBookCatalogFilters({
    q: 'systems', title: 'Database', author: 'Date', isbn: '978',
    category_id: '3', publication_year: '2019', page: '2', limit: '20',
  })
  const query = buildBookCatalogQuery(filters)

  assert.match(query.dataSql, /t\.category_id = \?/)
  assert.match(query.dataSql, /t\.publication_year = \?/)
  assert.match(query.dataSql, /CAST\(t\.publication_year AS TEXT\) = \?/)
  assert.match(query.dataSql, /author_filter\.normalized_name ILIKE \?/)
  assert.match(query.dataSql, /physical_copies pc/)
  assert.match(query.dataSql, /available_copies_count/)
  assert.match(query.dataSql, /current_condition_status/)
  assert.match(query.dataSql, /active_waiting_count/)
  assert.match(query.dataSql, /COALESCE\(stock\.available_copies_count, 0\) AS available_copies_count/)
  assert.match(query.dataSql, /pc\.material_id IS NOT NULL/)
  assert.match(query.dataSql, /condition_status NOT IN \('Lost','Damaged','For Repair'\)/)
  assert.match(query.dataSql, /pc\.availability_status = 'Available' AND pc\.material_id IS NOT NULL/)
  assert.match(query.dataSql, /visible_copy\.availability_status IN \('Available', 'Borrowed', 'Reserved'\)/)
  assert.match(query.countSql, /visible_copy\.lifecycle_status = 'Active'/)
  assert.match(query.dataSql, /LIMIT 20 OFFSET 20/)
  assert.ok(!query.dataSql.includes('Database'), 'request values must never be interpolated into SQL')
  assert.deepEqual(query.dataParameters.slice(0, 5), [3, 2019, '%Database%', '%date%', '%978%'])
})

test('book catalog rejects injection-shaped numeric filters before repository execution', () => {
  assert.throws(
    () => parseBookCatalogFilters({ category_id: '1 OR 1=1' }),
    (error: unknown) => typeof error === 'object' && error !== null && 'status' in error && error.status === 422,
  )
})

test('viewer capacity counts normalized titles instead of duplicate compatibility material rows', async () => {
  let statement = ''
  const database = {
    async execute(sql: string) {
      statement = sql
      return [[{ active_count: 1 }]]
    },
  } as unknown as Pool

  assert.equal(await queryViewerActiveBookCount(database, 12), 1)
  assert.match(statement, /COUNT\(DISTINCT COALESCE\(activity\.title_id, -activity\.material_id\)\)/)
  assert.match(statement, /COALESCE\(r\.book_title_id, reserved_copy\.title_id\)/)
})

test('copy details expose maintained labels and reject copies with conflicting circulation activity', async () => {
  const pg = new PGlite()
  try {
    await pg.exec(`
      CREATE TABLE physical_copies (
        physical_copy_id INT PRIMARY KEY, title_id INT, material_id INT, accession_number TEXT,
        barcode TEXT, availability_status TEXT, condition_status TEXT, lifecycle_status TEXT,
        shelf_location TEXT, condition_detail_id INT, dewey_classification_id INT
      );
      CREATE TABLE copy_conditions (condition_id INT PRIMARY KEY, name TEXT);
      CREATE TABLE dewey_classifications (classification_id INT, code TEXT, description TEXT);
      CREATE TABLE borrow_transactions (physical_copy_id INT, material_id INT, transaction_status TEXT, lost_confirmed_at TIMESTAMP);
      CREATE TABLE in_library_uses (physical_copy_id INT, ended_at TIMESTAMP);
      CREATE TABLE reservations (assigned_physical_copy_id INT, reservation_status TEXT);
      INSERT INTO copy_conditions VALUES (1, 'Light wear');
      INSERT INTO physical_copies VALUES
        (1, 5, 11, 'A-1', 'B-1', 'Available', 'Fair', 'Active', 'Shelf 1', 1, NULL),
        (2, 5, 12, 'A-2', 'B-2', 'Available', 'Good', 'Active', 'Shelf 1', NULL, NULL),
        (3, 5, 13, 'A-3', 'B-3', 'Available', 'Good', 'Active', 'Shelf 1', NULL, NULL),
        (4, 5, 14, 'A-4', 'B-4', 'Available', 'Good', 'Active', 'Shelf 1', NULL, NULL),
        (5, 5, 15, 'A-5', 'B-5', 'Available', 'For Repair', 'Active', 'Shelf 1', NULL, NULL),
        (6, 5, NULL, 'A-6', 'B-6', 'Available', 'Good', 'Active', 'Shelf 1', NULL, NULL),
        (7, 5, 17, 'A-7', 'B-7', 'Available', 'Good', 'Archived', 'Shelf 1', NULL, NULL),
        (8, 6, 18, 'A-8', 'B-8', 'Available', 'Good', 'Active', 'Shelf 2', NULL, NULL),
        (9, 5, 19, 'A-9', 'B-9', 'Reserved', 'Good', 'Active', 'Shelf 1', NULL, NULL);
      INSERT INTO borrow_transactions VALUES (NULL, 12, 'Borrowed', NULL), (1, 11, 'Overdue', NOW());
      INSERT INTO in_library_uses VALUES (3, NULL);
      INSERT INTO reservations VALUES (4, 'ready_for_pickup');
    `)
    const database = {
      async execute(sql: string, parameters: unknown[]) {
        return [(await pg.query(toPgPlaceholders(sql), parameters)).rows]
      },
    } as unknown as Pool

    const copies = await queryBookCopyDetails(database, 5)
    assert.deepEqual(copies.map(({ copyId, conditionLabel, canBorrow }) => [copyId, conditionLabel, canBorrow]), [
      [1, 'Light wear', true], [2, 'Good', false], [3, 'Good', false], [4, 'Good', false],
      [5, 'For Repair', false], [6, 'Good', false], [9, 'Good', false],
    ])
    assert.equal(copies[0]?.condition, 'Fair')
    assert.equal(copies[0]?.accessionNumber, 'A-1')
  } finally {
    await pg.close()
  }
})
