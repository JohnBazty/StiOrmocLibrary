import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import type { Pool } from '../../config/db.js'
import { toPgPlaceholders } from '../../config/sql.js'
import { buildReservationQueueQuery, queryReservationQueue } from './reservation-query.repository.ts'
import { parseQueueFilters } from './reservation.validation.ts'

test('queue query combines prepared status, dates, role, and user filters with contextual joins', () => {
  const filters = parseQueueFilters({ status: 'ready_for_pickup', dateFrom: '2026-08-01', dateTo: '2026-08-16', role: 'Student', user: 'John', page: '2', limit: '20' })
  const query = buildReservationQueueQuery(filters)
  assert.match(query.dataSql, /INNER JOIN users/)
  assert.match(query.dataSql, /INNER JOIN materials/)
  assert.match(query.dataSql, /LEFT JOIN categories/)
  assert.match(query.dataSql, /LEFT JOIN physical_copies/)
  assert.ok(!query.dataSql.includes('John'))
  assert.ok(query.dataParameters.includes('%John%'))
  assert.match(query.dataSql, /LIMIT 20 OFFSET 20/)
})

test('active queue includes waiting preparation and ready pickup and excludes completed history',()=>{
  const filters=parseQueueFilters({status:'active',page:1,limit:25})
  const query=buildReservationQueueQuery(filters)
  assert.match(query.dataSql,/r.reservation_status IN \('pending','approved','ready_for_pickup'\)/)
  assert.match(query.countSql,/r.reservation_status IN \('pending','approved','ready_for_pickup'\)/)
  assert.ok(!query.dataParameters.includes('active'))
})

test('queue kind filter defaults to Reservation, accepts CartHandover and rejects anything else', () => {
  const reservation = buildReservationQueueQuery(parseQueueFilters({ status: 'active' }))
  assert.match(reservation.dataSql, /r\.request_kind = \?/)
  assert.equal(reservation.dataParameters[0], 'Reservation')
  const cart = buildReservationQueueQuery(parseQueueFilters({ status: 'active', kind: 'CartHandover' }))
  assert.equal(cart.dataParameters[0], 'CartHandover')
  assert.equal(cart.countParameters[0], 'CartHandover')
  assert.throws(() => parseQueueFilters({ kind: "Reservation' OR 1=1" }), (e: any) => e.code === 'RESERVATION_FILTER_INVALID')
})

test('queue queries return waiting rows with no assigned copy and paginate within request kind and status', async () => {
  const postgres = new PGlite()
  try {
    await postgres.exec(`
      CREATE TABLE roles (role_id integer PRIMARY KEY, role_name text);
      CREATE TABLE users (user_id integer PRIMARY KEY, role_id integer REFERENCES roles, full_name text,
        institutional_id text, email text, course_or_strand text);
      CREATE TABLE accounts (account_id integer PRIMARY KEY, user_id integer);
      CREATE TABLE student_profiles (account_id integer, program_strand text);
      CREATE TABLE categories (category_id integer PRIMARY KEY, category_name text);
      CREATE TABLE titles (title_id integer PRIMARY KEY, title text);
      CREATE TABLE materials (material_id integer PRIMARY KEY, category_id integer, title text, material_type text, barcode text);
      CREATE TABLE physical_copies (physical_copy_id integer PRIMARY KEY, material_id integer UNIQUE, accession_number text,
        barcode text, shelf_location text);
      CREATE TABLE reservations (reservation_id integer PRIMARY KEY, user_id integer NOT NULL REFERENCES users,
        material_id integer NOT NULL REFERENCES materials, book_title_id integer, accession_id integer,
        assigned_physical_copy_id integer REFERENCES physical_copies, queue_position integer, reservation_status text,
        reserved_at timestamp, pickup_deadline timestamp, created_at timestamp, updated_at timestamp, request_kind text NOT NULL,
        last_skip_reason text, last_skipped_at timestamp, preparation_started_at timestamptz, ready_at timestamptz);
      CREATE TABLE book_request_events (event_id integer PRIMARY KEY, reservation_id integer);
      CREATE TABLE book_request_email_deliveries (event_id integer, status text);
      INSERT INTO roles VALUES (1,'Student'),(2,'Faculty');
      INSERT INTO users VALUES (1,1,'Test Student','S-1',NULL,NULL),(2,2,'Test Faculty','F-2',NULL,NULL);
      INSERT INTO categories VALUES (1,'Computing');
      INSERT INTO titles VALUES (1,'Data Systems');
      INSERT INTO materials VALUES (7,1,'Data Systems','Book','BOOK-7'),(8,1,'Data Systems','Book','BOOK-8'),
        (9,1,'Data Systems','Book','BOOK-9');
      INSERT INTO physical_copies VALUES (70,7,'ACC-7','BOOK-7','Shelf 1'),(80,8,'ACC-8','BOOK-8','Shelf 2'),
        (90,9,'ACC-9','BOOK-9','Shelf 3');
      INSERT INTO reservations
        (reservation_id,user_id,material_id,book_title_id,accession_id,assigned_physical_copy_id,queue_position,reservation_status,reserved_at,request_kind)
        VALUES (10,1,7,1,NULL,NULL,3,'pending','2026-12-01 08:00','Reservation'),
          (11,2,7,1,NULL,NULL,5,'pending','2026-12-01 09:00','Reservation'),
          (12,1,7,1,7,70,1,'ready_for_pickup','2026-12-02 08:00','Reservation'),
          (13,2,8,1,8,80,1,'approved','2026-12-01 08:00','CartHandover'),
          (14,1,7,1,7,70,1,'claimed','2026-11-30 09:00','Reservation'),
          (15,2,7,1,NULL,NULL,1,'expired','2026-11-30 10:00','Reservation'),
          (16,1,7,1,NULL,NULL,1,'cancelled','2026-11-30 11:00','Reservation'),
          (17,2,9,1,9,90,2,'approved','2026-12-02 09:00','Reservation'),
          (18,2,7,1,NULL,NULL,4,'approved','2026-12-01 08:30','Reservation');
    `)
    const database = { async execute(sql: string, params: unknown[]) {
      return [(await postgres.query(toPgPlaceholders(sql), params)).rows]
    } } as unknown as Pool
    const queue = (filters: Record<string, unknown>) => queryReservationQueue(database, parseQueueFilters(filters))

    const first = await queue({ status: 'active', limit: 2 })
    assert.deepEqual(first.items.map(row => row.reservationId), [12, 17])
    assert.deepEqual(first.pagination, { page: 1, limit: 2, total: 5, pages: 3 })
    const second = await queue({ status: 'active', limit: 2, page: 2 })
    assert.deepEqual(second.items.map(row => row.reservationId), [10, 18])
    for (const waiting of second.items) {
      assert.equal(waiting.materialTitle, 'Data Systems')
      assert.equal(waiting.assignedCopyId, null)
      assert.equal(waiting.barcode, null)
      assert.equal(waiting.statusLabel, 'Waiting for a copy')
    }
    assert.equal(second.items[1].status, 'approved', 'the legacy stored status is preserved')
    assert.deepEqual((await queue({ status: 'active', limit: 2, page: 3 })).items.map(row => row.reservationId), [11])
    assert.deepEqual((await queue({ kind: 'CartHandover', status: 'active' })).items.map(row => row.reservationId), [13])
    assert.deepEqual((await queue({ status: 'pending', role: 'Faculty', user: 'F-2', dateFrom: '2026-12-01', dateTo: '2026-12-01' })).items.map(row => row.reservationId), [18, 11])
    assert.deepEqual((await queue({ status: 'approved' })).items.map(row => row.reservationId), [17])
    assert.deepEqual((await queue({})).items.map(row => row.reservationId), [12, 17, 10, 18, 11, 14, 15, 16])
  } finally {
    await postgres.close()
  }
})

test('staff queue returns skip fields while the student listing never selects them', async () => {
  assert.match(buildReservationQueueQuery(parseQueueFilters({})).dataSql, /r\.last_skip_reason/)
  const { createReservationService } = await import('./reservation.service.ts')
  const database = { async execute(sql: string) {
    if (sql.includes('SELECT user_id FROM accounts')) return [[{ user_id: 4 }]]
    return [[{ reservation_id: 1, title: 'Clean Code', queue_position: 1, reservation_status: 'pending', last_skip_reason: 'Settle the outstanding library balance', last_skipped_at: new Date() }]]
  } }
  assert.doesNotMatch(JSON.stringify(await createReservationService(database as never).listForAccount(1)), /balance|skip/i)
})
