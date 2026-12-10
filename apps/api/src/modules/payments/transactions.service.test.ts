import assert from 'node:assert/strict'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { toPgPlaceholders } from '../../config/sql.js'
import { createTransactionsService, transactionFilters } from './transactions.service.ts'

test('transactions combine onsite receipts, filter and paginate without exposing another borrower', async t => {
  const pg = new PGlite(); t.after(() => pg.close())
  await pg.exec(`CREATE TABLE users(user_id bigint,account_status text);
    CREATE TABLE accounts(account_id bigint,user_id bigint,role text,account_status text);
    CREATE TABLE library_service_charges(charge_id bigint,user_id bigint);
    CREATE TABLE library_service_cash_payments(service_payment_id bigint,charge_id bigint,description_snapshot text,receipt_number text,receipt_status text,received_at timestamptz,amount_paid numeric);
    CREATE TABLE fine_payment_receipts(fine_payment_receipt_id bigint,user_id bigint,receipt_number text,payment_method text,receipt_status text,received_at timestamp,amount_received numeric);
    CREATE TABLE print_payment_receipts(print_receipt_id bigint,user_id bigint,receipt_number text,payment_method text,receipt_status text,received_at timestamp,amount_received numeric);
    INSERT INTO users VALUES(1,'Active'),(2,'Active');
    INSERT INTO accounts VALUES(7,1,'Student','Active'),(8,2,'Student','Active');
    INSERT INTO fine_payment_receipts VALUES(11,1,'FINE-11','Cash','Issued','2026-11-11 08:00',40),(99,2,'PRIVATE-99','Cash','Issued','2026-11-11 09:00',999);
    INSERT INTO print_payment_receipts VALUES(12,1,'PRINT-12','Cash','Issued','2026-11-11 10:00',50);`)
  const database = { execute: async (sql: string, values: unknown[] = []) => [(await pg.query(toPgPlaceholders(sql), values)).rows] } as never
  const service = createTransactionsService(database), actor = { accountId: 7, role: 'Student' }
  const result = await service.list(actor, { limit: 1 })
  assert.equal(result.pagination.total, 2); assert.equal(result.items[0].reference, 'PRINT-12')
  assert.equal(result.items[0].amountCentavos, 5000)
  assert.equal((await service.list(actor, { page: 2, limit: 1 })).items[0].reference, 'FINE-11')
  assert.equal((await service.list(actor, { channel: 'Online' })).items.length, 0)
  assert.equal((await service.list(actor, { search: 'FINE-11' })).pagination.total, 1)
  await assert.rejects(service.list({ accountId: 7, role: 'Staff' }, {}))
  for (const query of [{ page: 0 }, { channel: ['Online'] }, { search: ['x'] }, { limit: 500 }]) assert.throws(() => transactionFilters(query))
  await pg.exec(`ALTER TABLE fine_payment_receipts ADD COLUMN confirmation_source text, ADD COLUMN online_payment_attempt_id uuid;
    ALTER TABLE print_payment_receipts ADD COLUMN confirmation_source text, ADD COLUMN online_payment_attempt_id uuid;
    CREATE TABLE online_payment_attempts(payment_id uuid,account_id bigint,user_id bigint,print_request_id bigint,fine_id bigint,lost_book_report_id bigint,
      channel_code text,state text,created_at timestamptz,total_centavos bigint,principal_centavos bigint,fee_centavos bigint,balance_before_centavos bigint);
    INSERT INTO online_payment_attempts VALUES
      ('00000000-0000-4000-8000-000000000001',7,1,null,1,null,'GCASH','Succeeded','2026-11-12 08:00Z',4140,4000,140,10000),
      ('00000000-0000-4000-8000-000000000002',8,2,null,2,null,'GCASH','Active','2026-11-12 09:00Z',99900,99000,900,99000),
      ('00000000-0000-4000-8000-000000000003',7,2,null,2,null,'GCASH','Active','2026-11-12 09:00Z',99900,99000,900,99000);
    INSERT INTO fine_payment_receipts VALUES(13,1,'ONLINE-13','GCash','Issued','2026-11-12 08:01',40,'Xendit','00000000-0000-4000-8000-000000000001');`)
  const online = await service.list(actor, { channel: 'Online' })
  assert.equal(online.pagination.total, 1, 'Both account and linked borrower must own an online attempt')
  assert.equal(online.items[0].reference, 'ONLINE-13'); assert.equal(online.items[0].receiptId, 13)
  assert.equal(online.items[0].payment?.principalCentavos, 4000)
  assert.equal((await service.list(actor, {})).pagination.total, 3, 'Xendit receipt is not counted again as onsite')
  const preview = [{ id: 'Test:one', channel: 'Online', kind: 'Printing', description: 'Test checkout — bill remains unpaid', reference: 'Test ONE', method: 'QRPH', status: 'Cancelled', occurred_at: '2026-11-12T10:00:00Z', amount_centavos: 5150, principal_centavos: 5000, fee_centavos: 150, receipt_id: null, payment: { localPreview: true, state: 'Cancelled', receiptId: null } }]
  const combined = await service.list(actor, {}, preview)
  assert.equal(combined.pagination.total, 4); assert.equal(combined.items[0].payment?.localPreview, true)
  await pg.exec(`CREATE TABLE gcash_payment_submissions(submission_id uuid,account_id bigint,user_id bigint,print_request_id bigint,fine_id bigint,lost_book_report_id bigint,service_charge_id bigint,amount_php numeric(10,2),gcash_reference char(13),review_status text,review_note text,created_at timestamptz);
    INSERT INTO gcash_payment_submissions VALUES
      ('00000000-0000-4000-8000-000000000099',7,1,101,null,null,null,35.00,'0012345678901','Pending',null,'2026-11-12 11:00Z'),
      ('00000000-0000-4000-8000-000000000098',8,2,102,null,null,null,99.00,'9999999999999','Pending',null,'2026-11-12 11:05Z');`)
  const withGcash = await service.list(actor, { channel: 'Online' })
  assert.equal(withGcash.pagination.total, 2)
  assert.equal(withGcash.items[0].reference, '0012345678901')
  assert.equal(withGcash.items[0].status, 'Pending')

  // Verify mock GCash receipts pending review, printing refunds, status filters, and summary counts
  await pg.exec(`CREATE TABLE mock_gcash_checkouts(mock_checkout_id uuid,direction text,account_id bigint,user_id bigint,kind text,target_id bigint,amount_php numeric(10,2),gcash_reference char(13),status text,created_at timestamptz);
    INSERT INTO mock_gcash_checkouts VALUES
      ('00000000-0000-4000-8000-000000000111','BorrowerPayment',7,1,'Fine',55,25.00,'9001111111111','ReceiptGenerated','2026-11-12 12:00Z'),
      ('00000000-0000-4000-8000-000000000112','BorrowerPayment',7,1,'Fine',56,25.00,'9002222222222','SentToAdmin','2026-11-12 12:01Z'),
      ('00000000-0000-4000-8000-000000000113','BorrowerPayment',8,2,'Fine',57,99.00,'9003333333333','ReceiptGenerated','2026-11-12 12:02Z');
    CREATE TABLE print_payment_refunds(refund_id uuid,refund_number text,request_id bigint,user_id bigint,refund_method text,refund_amount_php numeric(10,2),refund_status text,gcash_refund_reference char(13),created_at timestamptz,updated_at timestamptz,completed_at timestamptz);
    INSERT INTO print_payment_refunds VALUES
      ('00000000-0000-4000-8000-000000000222',null,101,1,'GCash',35.00,'Requested',null,'2026-11-12 13:00Z','2026-11-12 13:00Z',null),
      ('00000000-0000-4000-8000-000000000223','RF-20261112-AAA',102,1,'Cash',15.00,'Completed',null,'2026-11-12 13:05Z','2026-11-12 13:06Z','2026-11-12 13:06Z'),
      ('00000000-0000-4000-8000-000000000224','RF-PRIVATE',103,2,'Cash',99.00,'Completed',null,'2026-11-12 13:10Z','2026-11-12 13:10Z','2026-11-12 13:10Z');`)

  const allRecords = await service.list(actor, { status: 'all' })
  assert.equal(allRecords.summary.totalRecords, 7)
  assert.equal(allRecords.summary.paidCount, 4)
  assert.equal(allRecords.summary.pendingCount, 3)
  assert.equal(allRecords.summary.returnedCount, 0)
  assert.equal(allRecords.summary.paidCentavos, 13140)
  assert.equal(allRecords.summary.pendingCentavos, 9500)

  const pendingOnly = await service.list(actor, { status: 'pending' })
  assert.equal(pendingOnly.pagination.total, 3)
  assert.deepEqual(pendingOnly.items.map(item => item.status), ['Requested', 'ReceiptGenerated', 'Pending'])

  const paidOnly = await service.list(actor, { status: 'paid' })
  assert.equal(paidOnly.pagination.total, 4)
  assert.equal(paidOnly.items[0].kind, 'PrintingRefund')
  assert.equal(paidOnly.items[0].reference, 'RF-20261112-AAA')

  // Unpaid print requests appear as pending print records (and do not duplicate requests with an active Pending GCash submission)
  await pg.exec(`CREATE TABLE print_requests(request_id bigint,user_id bigint,file_name text,calculated_cost numeric(10,2),payment_status text,job_status text,preferred_payment_method text,created_at timestamp);
    INSERT INTO print_requests VALUES
      (101,1,'already-submitted-gcash.pdf',35.00,'Unpaid','Pending','Online','2026-11-12 10:50'),
      (205,1,'lecture-notes.pdf',60.00,'Unpaid','Pending','Cash','2026-11-12 14:00'),
      (206,1,'cancelled-job.pdf',20.00,'Unpaid','Cancelled','Cash','2026-11-12 14:05'),
      (207,2,'private-other-user.pdf',80.00,'Unpaid','Pending','Cash','2026-11-12 14:10');`)
  const withPrintRequests = await service.list(actor, { status: 'pending' })
  assert.equal(withPrintRequests.pagination.total, 4)
  assert.equal(withPrintRequests.items[0].id, 'PrintRequest:205')
  assert.equal(withPrintRequests.items[0].description, 'lecture-notes.pdf')
  assert.equal(withPrintRequests.items[0].status, 'Unpaid')
  assert.equal(withPrintRequests.items[0].amountCentavos, 6000)

  assert.throws(() => transactionFilters({ status: 'invalid' }))

  await pg.exec("UPDATE accounts SET account_status='Deactivated' WHERE account_id=7")
  await assert.rejects(service.list(actor, {}))
})
