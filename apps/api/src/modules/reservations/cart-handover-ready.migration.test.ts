import assert from 'node:assert/strict'
import test from 'node:test'
import { runMigrationInPglite } from '../../test-utils/pglite-migration.ts'

// The live constraint before 096 (027 plus a later manual change that allowed 'expired').
const stubs = `
  CREATE TABLE reservations (
    reservation_id bigint PRIMARY KEY, request_kind varchar(20) NOT NULL DEFAULT 'Reservation',
    assigned_physical_copy_id bigint, accession_id bigint, reservation_status text NOT NULL,
    ready_at timestamptz, pickup_deadline timestamp
  );
  ALTER TABLE reservations ADD CONSTRAINT ck_cart_handover_assignment CHECK (
    request_kind <> 'CartHandover' OR (
      assigned_physical_copy_id IS NOT NULL AND accession_id IS NOT NULL
      AND reservation_status IN ('approved','claimed','cancelled','expired') AND ready_at IS NULL
    )
  );
  INSERT INTO reservations VALUES
    (1,'CartHandover',10,10,'approved',NULL,'2026-12-11 23:59'),
    (2,'CartHandover',11,11,'claimed',NULL,NULL),
    (3,'Reservation',NULL,NULL,'pending',NULL,NULL);
`

const markReady = `UPDATE reservations SET reservation_status='ready_for_pickup',ready_at=now() WHERE reservation_id=1`

test('096 lets staff Mark ready a cart handover and keeps the other cart rules', async (t) => {
  const db = await runMigrationInPglite('096_cart_handover_mark_ready.sql', stubs)
  t.after(() => db.close())

  await db.queryAs('library_owner', markReady)
  await db.queryAs('library_owner', `UPDATE reservations SET reservation_status='claimed' WHERE reservation_id=1`)
  const rows = await db.queryAs('library_owner', 'SELECT reservation_id,reservation_status,ready_at IS NOT NULL AS ready FROM reservations ORDER BY reservation_id')
  assert.deepEqual(rows.rows, [
    { reservation_id: 1, reservation_status: 'claimed', ready: true },
    { reservation_id: 2, reservation_status: 'claimed', ready: false },
    { reservation_id: 3, reservation_status: 'pending', ready: false },
  ])

  await assert.rejects(db.queryAs('library_owner', `INSERT INTO reservations VALUES (4,'CartHandover',12,12,'approved',now(),NULL)`), /ck_cart_handover_assignment/)
  await assert.rejects(db.queryAs('library_owner', `INSERT INTO reservations VALUES (5,'CartHandover',NULL,NULL,'ready_for_pickup',now(),NULL)`), /ck_cart_handover_assignment/)
  await assert.rejects(db.queryAs('library_owner', `INSERT INTO reservations VALUES (6,'CartHandover',13,13,'pending',NULL,NULL)`), /ck_cart_handover_assignment/)
})
