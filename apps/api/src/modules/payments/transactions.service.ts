import { db, type Pool, type RowDataPacket } from '../../config/db.js'
import { paymentError, positiveId } from './payments.validation.ts'
import { publicPayment, type PaymentActor } from './payments.service.ts'

const PAID_STATUSES = `('Issued','Succeeded','Verified','Completed')`
const PENDING_STATUSES = `('Pending','ReceiptGenerated','Requested','Approved','Active','Creating','Prepared','Review','Unpaid','Partially Paid','Accruing')`
const OTHER_STATUSES = `('Rejected','Reversed','Cancelled','Expired')`

export function transactionFilters(query: Record<string, unknown>) {
  const channel = query.channel ?? 'all'
  const status = query.status ?? 'all'
  const search = query.search ?? ''
  const page = Number(query.page ?? 1), limit = Number(query.limit ?? 25)
  if (!['all', 'Online', 'Onsite'].includes(String(channel)) || typeof channel !== 'string'
    || !['all', 'paid', 'pending', 'other'].includes(String(status)) || typeof status !== 'string'
    || typeof search !== 'string' || search.length > 120
    || !Number.isSafeInteger(page) || page < 1 || page > 10000
    || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw paymentError('Choose valid transaction filters.')
  return { channel, status, search: search.trim(), page, limit }
}

export function createTransactionsService(database: Pool = db) {
  return {
    async list(actor: PaymentActor, query: Record<string, unknown>, preview: unknown[] = []) {
      if (!['Student', 'Faculty'].includes(String(actor.role))) throw paymentError('Use a borrower account.', 'PAYMENT_ROLE_FORBIDDEN', 403)
      const accountId = positiveId(actor.accountId), filters = transactionFilters(query)
      const [owners] = await database.execute<RowDataPacket[]>(`SELECT a.user_id FROM accounts a JOIN users u USING(user_id)
        WHERE a.account_id=? AND a.role=? AND a.account_status='Active' AND u.account_status='Active'`, [accountId, actor.role])
      if (!owners.length) throw paymentError('Sign in again.', 'PAYMENT_OWNER_UNAVAILABLE', 401)
      const userId = Number(owners[0].user_id)
      const [tables] = await database.execute<RowDataPacket[]>(
        `SELECT to_regclass('public.online_payment_attempts') IS NOT NULL AS installed,
                to_regclass('public.gcash_payment_submissions') IS NOT NULL AS gcash_installed,
                to_regclass('public.payment_receipt_deliveries') IS NOT NULL AS deliveries_installed,
                to_regclass('public.mock_gcash_checkouts') IS NOT NULL AS mock_gcash_installed,
                to_regclass('public.print_payment_refunds') IS NOT NULL AS refunds_installed,
                to_regclass('public.print_cash_payments') IS NOT NULL AS print_cash_installed,
                to_regclass('public.print_requests') IS NOT NULL AS print_requests_installed,
                to_regclass('public.fines') IS NOT NULL AS fines_installed,
                to_regclass('public.fine_payment_allocations') IS NOT NULL AS fine_allocations_installed,
                to_regclass('public.fine_adjustments') IS NOT NULL AS fine_adjustments_installed,
                to_regclass('public.lost_book_reports') IS NOT NULL AS lost_books_installed,
                to_regclass('public.library_service_charges') IS NOT NULL AS service_charges_installed`,
      )
      const onsite = (table: string, id: string, kind: string, description: string) => `SELECT '${kind}:'||r.${id} AS id,
        'Onsite'::text AS channel,'${kind}'::text AS kind,${description} AS description,
        COALESCE(r.receipt_number,'Payment record') AS reference,r.payment_method AS method,r.receipt_status AS status,
        (r.received_at AT TIME ZONE 'UTC') AS occurred_at,
        round(COALESCE((to_jsonb(r)->>'total_received')::numeric,r.amount_received)*100)::bigint AS amount_centavos,
        round(r.amount_received*100)::bigint AS principal_centavos,
        COALESCE((to_jsonb(r)->>'transaction_fee_centavos')::bigint,0) AS fee_centavos,
        r.${id}::bigint AS receipt_id,NULL::jsonb AS payment
        FROM ${table} r WHERE r.user_id=? AND COALESCE(to_jsonb(r)->>'confirmation_source','Legacy')<>'Xendit'`
      const sources = [onsite('fine_payment_receipts', 'fine_payment_receipt_id', 'Fine', "'Fine payment'::text"),
        onsite('print_payment_receipts', 'print_receipt_id', 'Printing', "COALESCE(to_jsonb(r)->>'file_name_snapshot',to_jsonb(r)->>'file_name','Printing payment')")]
      sources.push(`SELECT 'Other:'||p.service_payment_id,'Onsite','Other',p.description_snapshot,p.receipt_number,
        COALESCE(to_jsonb(p)->>'payment_method','Cash'),p.receipt_status,p.received_at,
        round(p.amount_paid*100)::bigint,round(p.amount_paid*100)::bigint,0::bigint,p.service_payment_id,NULL::jsonb
        FROM library_service_cash_payments p JOIN library_service_charges c ON c.charge_id=p.charge_id WHERE c.user_id=?`)
      const values: unknown[] = [userId, userId, userId]
      if (tables[0]?.print_cash_installed && tables[0]?.print_requests_installed) {
        sources.push(`SELECT 'PrintCash:'||c.print_cash_payment_id,'Onsite','Printing',
          COALESCE(pr.file_name,'Printing payment'),'Cash payment','Cash','Issued',
          (c.received_at AT TIME ZONE 'UTC'),
          round(c.amount_paid*100)::bigint,round(c.amount_paid*100)::bigint,0::bigint,NULL::bigint,NULL::jsonb
          FROM print_cash_payments c
          JOIN print_requests pr ON pr.request_id=c.request_id
          WHERE pr.user_id=?
            AND NOT EXISTS (SELECT 1 FROM print_payment_receipts r WHERE r.print_cash_payment_id=c.print_cash_payment_id)`)
        values.push(userId)
      }
      if (tables[0]?.print_requests_installed) {
        const noPendingGcash = tables[0]?.gcash_installed
          ? ` AND NOT EXISTS (SELECT 1 FROM gcash_payment_submissions s WHERE s.print_request_id=pr.request_id AND s.user_id=pr.user_id AND s.review_status='Pending')`
          : ''
        const noPendingMock = tables[0]?.mock_gcash_installed
          ? ` AND NOT EXISTS (SELECT 1 FROM mock_gcash_checkouts m WHERE m.direction='BorrowerPayment' AND m.kind='Printing' AND m.target_id=pr.request_id AND m.user_id=pr.user_id AND m.status='ReceiptGenerated')`
          : ''
        sources.push(`SELECT 'PrintRequest:'||pr.request_id,
          CASE WHEN COALESCE(to_jsonb(pr)->>'preferred_payment_method','Online')='Cash' THEN 'Onsite' ELSE 'Online' END,
          'Printing',
          COALESCE(pr.file_name,'Printing request'),
          'PRINT-REQ-'||pr.request_id,
          CASE WHEN COALESCE(to_jsonb(pr)->>'preferred_payment_method','Online')='Cash' THEN 'Cash' ELSE 'GCash' END,
          CASE WHEN pr.payment_status='Partially Paid' THEN 'Partially Paid' ELSE 'Unpaid' END,
          (pr.created_at AT TIME ZONE 'UTC'),
          GREATEST(0,round((pr.calculated_cost-COALESCE((SELECT SUM(r.amount_received) FROM print_payment_receipts r WHERE to_jsonb(r)->>'request_id'=pr.request_id::text AND r.receipt_status='Issued'),0))*100)::bigint),
          GREATEST(0,round((pr.calculated_cost-COALESCE((SELECT SUM(r.amount_received) FROM print_payment_receipts r WHERE to_jsonb(r)->>'request_id'=pr.request_id::text AND r.receipt_status='Issued'),0))*100)::bigint),
          0::bigint,NULL::bigint,
          jsonb_build_object('printRequest',true,'requestId',pr.request_id,'jobStatus',pr.job_status,'paymentStatus',pr.payment_status,
            'preferredMethod',COALESCE(to_jsonb(pr)->>'preferred_payment_method','Online'))
          FROM print_requests pr
          WHERE pr.user_id=?
            AND pr.job_status<>'Cancelled'
            AND pr.payment_status IN ('Unpaid','Partially Paid')
            AND pr.calculated_cost>COALESCE((SELECT SUM(r.amount_received) FROM print_payment_receipts r WHERE to_jsonb(r)->>'request_id'=pr.request_id::text AND r.receipt_status='Issued'),0)${noPendingGcash}${noPendingMock}`)
        values.push(userId)
      }
      if (tables[0]?.fines_installed) {
        const paidFineExpr = tables[0]?.fine_allocations_installed
          ? `COALESCE((SELECT SUM(a.amount_allocated) FROM fine_payment_allocations a INNER JOIN fine_payment_receipts r ON r.fine_payment_receipt_id=a.fine_payment_receipt_id AND r.receipt_status='Issued' WHERE a.fine_id=f.fine_id),0)`
          : '0'
        const adjFineExpr = tables[0]?.fine_adjustments_installed
          ? `COALESCE((SELECT SUM(fa.amount_adjusted) FROM fine_adjustments fa WHERE fa.fine_id=f.fine_id),0)`
          : '0'
        const noPendingFineGcash = tables[0]?.gcash_installed
          ? ` AND NOT EXISTS (SELECT 1 FROM gcash_payment_submissions s WHERE s.fine_id=f.fine_id AND s.user_id=f.user_id AND s.review_status='Pending')`
          : ''
        const noPendingFineMock = tables[0]?.mock_gcash_installed
          ? ` AND NOT EXISTS (SELECT 1 FROM mock_gcash_checkouts m WHERE m.direction='BorrowerPayment' AND m.kind='Fine' AND m.target_id=f.fine_id AND m.user_id=f.user_id AND m.status='ReceiptGenerated')`
          : ''
        sources.push(`SELECT 'FineCharge:'||f.fine_id,'Onsite','Fine',
          COALESCE(NULLIF(trim(to_jsonb(f)->>'notes'),''),CASE WHEN f.fine_type='Infraction' THEN 'Conduct violation fine' ELSE 'Overdue library fine' END),
          'FINE-'||f.fine_id,'Unpaid',f.payment_status,
          COALESCE((f.applied_date AT TIME ZONE 'UTC'),NOW()),
          GREATEST(0,round((f.fine_amount-${paidFineExpr}-${adjFineExpr})*100)::bigint),
          GREATEST(0,round((f.fine_amount-${paidFineExpr}-${adjFineExpr})*100)::bigint),
          0::bigint,NULL::bigint,
          jsonb_build_object('openCharge',true,'chargeKind','Fine','targetId',f.fine_id,'paymentStatus',f.payment_status)
          FROM fines f
          WHERE f.user_id=?
            AND f.payment_status IN ('Accruing','Unpaid','Partially Paid')
            AND (f.fine_amount-${paidFineExpr}-${adjFineExpr})>0${noPendingFineGcash}${noPendingFineMock}`)
        values.push(userId)
      }
      if (tables[0]?.lost_books_installed) {
        const paidLossExpr = tables[0]?.fine_allocations_installed
          ? `COALESCE((SELECT SUM(a.amount_allocated) FROM fine_payment_allocations a INNER JOIN fine_payment_receipts r ON r.fine_payment_receipt_id=a.fine_payment_receipt_id AND r.receipt_status='Issued' WHERE a.lost_book_report_id=l.lost_book_report_id),0)`
          : '0'
        const noPendingLossGcash = tables[0]?.gcash_installed
          ? ` AND NOT EXISTS (SELECT 1 FROM gcash_payment_submissions s WHERE s.lost_book_report_id=l.lost_book_report_id AND s.user_id=l.user_id AND s.review_status='Pending')`
          : ''
        const noPendingLossMock = tables[0]?.mock_gcash_installed
          ? ` AND NOT EXISTS (SELECT 1 FROM mock_gcash_checkouts m WHERE m.direction='BorrowerPayment' AND m.kind='LostBook' AND m.target_id=l.lost_book_report_id AND m.user_id=l.user_id AND m.status='ReceiptGenerated')`
          : ''
        sources.push(`SELECT 'LostBookCharge:'||l.lost_book_report_id,'Onsite','LostBook',
          'Lost-book replacement charge','LOST-'||l.lost_book_report_id,'Unpaid','Unpaid',
          COALESCE((l.reported_at AT TIME ZONE 'UTC'),NOW()),
          GREATEST(0,round((l.replacement_charge-${paidLossExpr})*100)::bigint),
          GREATEST(0,round((l.replacement_charge-${paidLossExpr})*100)::bigint),
          0::bigint,NULL::bigint,
          jsonb_build_object('openCharge',true,'chargeKind','LostBook','targetId',l.lost_book_report_id,'paymentStatus',l.payment_status)
          FROM lost_book_reports l
          WHERE l.user_id=?
            AND l.report_status='Confirmed'
            AND l.payment_status='Unpaid'
            AND COALESCE(l.replacement_charge,0)-${paidLossExpr}>0${noPendingLossGcash}${noPendingLossMock}`)
        values.push(userId)
      }
      if (tables[0]?.service_charges_installed) {
        const noPendingSvcGcash = tables[0]?.gcash_installed
          ? ` AND NOT EXISTS (SELECT 1 FROM gcash_payment_submissions s WHERE s.service_charge_id=c.charge_id AND s.user_id=c.user_id AND s.review_status='Pending')`
          : ''
        const noPendingSvcMock = tables[0]?.mock_gcash_installed
          ? ` AND NOT EXISTS (SELECT 1 FROM mock_gcash_checkouts m WHERE m.direction='BorrowerPayment' AND m.kind='Other' AND m.target_id=c.charge_id AND m.user_id=c.user_id AND m.status='ReceiptGenerated')`
          : ''
        sources.push(`SELECT 'ServiceCharge:'||c.charge_id,'Onsite','Other',
          COALESCE(to_jsonb(c)->>'description','Library service charge'),'SVC-'||c.charge_id,'Unpaid','Unpaid',
          COALESCE((to_jsonb(c)->>'created_at')::timestamptz,NOW()),
          GREATEST(0,round((COALESCE((to_jsonb(c)->>'amount_assessed')::numeric,0)-COALESCE((SELECT SUM(p.amount_paid) FROM library_service_cash_payments p WHERE p.charge_id=c.charge_id AND p.receipt_status='Issued'),0))*100)::bigint),
          GREATEST(0,round((COALESCE((to_jsonb(c)->>'amount_assessed')::numeric,0)-COALESCE((SELECT SUM(p.amount_paid) FROM library_service_cash_payments p WHERE p.charge_id=c.charge_id AND p.receipt_status='Issued'),0))*100)::bigint),
          0::bigint,NULL::bigint,
          jsonb_build_object('openCharge',true,'chargeKind','Other','targetId',c.charge_id,'paymentStatus','Unpaid')
          FROM library_service_charges c
          WHERE c.user_id=?
            AND COALESCE(to_jsonb(c)->>'charge_status','Active')='Active'
            AND COALESCE((to_jsonb(c)->>'amount_assessed')::numeric,0)>COALESCE((SELECT SUM(p.amount_paid) FROM library_service_cash_payments p WHERE p.charge_id=c.charge_id AND p.receipt_status='Issued'),0)${noPendingSvcGcash}${noPendingSvcMock}`)
        values.push(userId)
      }
      if (tables[0]?.gcash_installed) {
        const printNameExpr = tables[0]?.print_requests_installed
          ? `COALESCE((SELECT pr.file_name FROM print_requests pr WHERE pr.request_id=s.print_request_id),'Printing payment (GCash)')`
          : `'Printing payment (GCash)'`
        sources.push(`SELECT 'GCash:'||s.submission_id,'Online',
          CASE WHEN s.print_request_id IS NOT NULL THEN 'Printing'
               WHEN s.fine_id IS NOT NULL THEN 'Fine'
               WHEN s.lost_book_report_id IS NOT NULL THEN 'LostBook'
               ELSE 'Other' END,
          CASE WHEN s.print_request_id IS NOT NULL THEN ${printNameExpr}
               WHEN s.fine_id IS NOT NULL THEN 'Library fine (GCash)'
               WHEN s.lost_book_report_id IS NOT NULL THEN 'Lost-book replacement (GCash)'
               ELSE 'Service charge (GCash)' END,
          s.gcash_reference::text,'GCash',s.review_status,s.created_at,
          round(s.amount_php*100)::bigint,round(s.amount_php*100)::bigint,0::bigint,NULL::bigint,
          jsonb_build_object('gcashSubmission',true,'submissionId',s.submission_id,'reviewStatus',s.review_status,
            'reviewNote',s.review_note,'gcashReference',s.gcash_reference)
          FROM gcash_payment_submissions s
          WHERE s.account_id=? AND s.user_id=?
            AND (s.review_status IN ('Pending','Rejected','Cancelled')
              OR (s.review_status='Verified'
                AND NOT EXISTS (SELECT 1 FROM print_payment_receipts r WHERE to_jsonb(r)->>'gcash_submission_id'=s.submission_id::text)
                AND NOT EXISTS (SELECT 1 FROM fine_payment_receipts r WHERE to_jsonb(r)->>'gcash_submission_id'=s.submission_id::text)
                AND NOT EXISTS (SELECT 1 FROM library_service_cash_payments r WHERE to_jsonb(r)->>'gcash_submission_id'=s.submission_id::text)))`)
        values.push(accountId, userId)
      }
      if (tables[0]?.mock_gcash_installed) {
        sources.push(`SELECT 'MockGCash:'||m.mock_checkout_id,'Online',m.kind,
          CASE WHEN m.kind='Printing' THEN 'Printing payment (GCash receipt)'
               WHEN m.kind='Fine' THEN 'Library fine (GCash receipt)'
               WHEN m.kind='LostBook' THEN 'Lost-book replacement (GCash receipt)'
               ELSE 'Service charge (GCash receipt)' END,
          m.gcash_reference::text,'GCash',m.status,m.created_at,
          round(m.amount_php*100)::bigint,round(m.amount_php*100)::bigint,0::bigint,NULL::bigint,
          jsonb_build_object('mockGcashCheckout',true,'checkoutId',m.mock_checkout_id,'kind',m.kind,
            'targetId',m.target_id,'status',m.status,'gcashReference',m.gcash_reference)
          FROM mock_gcash_checkouts m
          WHERE m.direction='BorrowerPayment' AND m.account_id=? AND m.user_id=? AND m.status='ReceiptGenerated'`)
        values.push(accountId, userId)
      }
      if (tables[0]?.refunds_installed) {
        sources.push(`SELECT 'Refund:'||rf.refund_id,
          CASE WHEN rf.refund_method='GCash' THEN 'Online' ELSE 'Onsite' END,
          'PrintingRefund',
          'Printing refund ('||rf.refund_method||')',
          COALESCE(rf.refund_number,rf.gcash_refund_reference::text,'Printing refund'),
          rf.refund_method,rf.refund_status,COALESCE(rf.completed_at,rf.updated_at,rf.created_at),
          round(rf.refund_amount_php*100)::bigint,round(rf.refund_amount_php*100)::bigint,0::bigint,NULL::bigint,
          jsonb_build_object('printingRefund',true,'refundId',rf.refund_id,'requestId',rf.request_id,'refundStatus',rf.refund_status)
          FROM print_payment_refunds rf
          WHERE rf.user_id=?`)
        values.push(userId)
      }
      if (tables[0]?.installed) {
        sources.push(`SELECT 'Online:'||p.payment_id,'Online',CASE WHEN p.print_request_id IS NOT NULL THEN 'Printing' WHEN p.fine_id IS NOT NULL THEN 'Fine' ELSE 'LostBook' END,
          CASE WHEN p.print_request_id IS NOT NULL THEN 'Printing payment' ELSE 'Fine payment' END,
          COALESCE((SELECT r.receipt_number FROM print_payment_receipts r WHERE r.online_payment_attempt_id=p.payment_id),
            (SELECT r.receipt_number FROM fine_payment_receipts r WHERE r.online_payment_attempt_id=p.payment_id),'Online payment'),
          p.channel_code,p.state,p.created_at,p.total_centavos,p.principal_centavos,p.fee_centavos,
          COALESCE((SELECT r.print_receipt_id FROM print_payment_receipts r WHERE r.online_payment_attempt_id=p.payment_id),
            (SELECT r.fine_payment_receipt_id FROM fine_payment_receipts r WHERE r.online_payment_attempt_id=p.payment_id)),to_jsonb(p)
          FROM online_payment_attempts p WHERE p.account_id=? AND p.user_id=? AND p.state<>'Quoted'`)
        values.push(accountId, userId)
      }
      sources.push(`SELECT id,channel,kind,description,reference,method,status,occurred_at,amount_centavos,principal_centavos,fee_centavos,receipt_id,payment
        FROM jsonb_to_recordset(?::jsonb) AS sample(id text,channel text,kind text,description text,reference text,method text,status text,
          occurred_at timestamptz,amount_centavos bigint,principal_centavos bigint,fee_centavos bigint,receipt_id bigint,payment jsonb)`)
      values.push(JSON.stringify(preview))
      const statusClause = `(?='all' OR (?='paid' AND status IN ${PAID_STATUSES}) OR (?='pending' AND status IN ${PENDING_STATUSES}) OR (?='other' AND status IN ${OTHER_STATUSES}))`
      const where = `(?='all' OR channel=?) AND ${statusClause} AND (?='' OR position(lower(?) IN lower(description||' '||reference||' '||method))>0)`
      const cte = `WITH transactions AS (${sources.join(' UNION ALL ')})`
      const filtersValues = [filters.channel, filters.channel, filters.status, filters.status, filters.status, filters.status, filters.search, filters.search]
      const [summaryRows] = await database.execute<RowDataPacket[]>(
        `${cte} SELECT
          count(*)::int AS total_records,
          count(*) FILTER (WHERE status IN ${PAID_STATUSES})::int AS paid_count,
          COALESCE(sum(amount_centavos) FILTER (WHERE status IN ${PAID_STATUSES} AND kind<>'PrintingRefund'),0)::bigint AS paid_centavos,
          count(*) FILTER (WHERE status IN ${PENDING_STATUSES})::int AS pending_count,
          COALESCE(sum(amount_centavos) FILTER (WHERE status IN ${PENDING_STATUSES}),0)::bigint AS pending_centavos,
          count(*) FILTER (WHERE status IN ${OTHER_STATUSES})::int AS returned_count
          FROM transactions`,
        values,
      )
      const [counts] = await database.execute<RowDataPacket[]>(`${cte} SELECT count(*)::int AS total FROM transactions WHERE ${where}`, [...values, ...filtersValues])
      const [rows] = await database.execute<RowDataPacket[]>(`${cte} SELECT * FROM transactions WHERE ${where}
        ORDER BY occurred_at DESC,id LIMIT ? OFFSET ?`, [...values, ...filtersValues, filters.limit, (filters.page - 1) * filters.limit])
      const deliveryMap = new Map<string, { deliveryId: string; sentAt: unknown; hasStaffProofImage: boolean }>()
      if (tables[0]?.deliveries_installed && rows.length > 0) {
        const [deliveryRows] = await database.execute<RowDataPacket[]>(
          `SELECT DISTINCT ON (receipt_kind, COALESCE(print_receipt_id, fine_payment_receipt_id, service_payment_id))
             delivery_id, receipt_kind, print_receipt_id, fine_payment_receipt_id, service_payment_id,
             sent_at, (proof_storage_key IS NOT NULL) AS has_staff_proof_image
           FROM payment_receipt_deliveries
           WHERE recipient_user_id = ? AND receipt_kind IN ('Printing', 'Fine', 'ServiceCharge')
           ORDER BY receipt_kind, COALESCE(print_receipt_id, fine_payment_receipt_id, service_payment_id), sent_at DESC`,
          [userId],
        )
        for (const d of deliveryRows) {
          const txKind = d.receipt_kind === 'ServiceCharge' ? 'Other' : String(d.receipt_kind)
          const id = d.print_receipt_id ?? d.fine_payment_receipt_id ?? d.service_payment_id
          if (id != null) {
            deliveryMap.set(`${txKind}:${Number(id)}`, {
              deliveryId: String(d.delivery_id),
              sentAt: d.sent_at,
              hasStaffProofImage: Boolean(d.has_staff_proof_image),
            })
          }
        }
      }
      const s = summaryRows[0] ?? {}
      return {
        items: rows.map(row => {
          const receiptIdNum = row.receipt_id ? Number(row.receipt_id) : null
          const delivery = receiptIdNum ? deliveryMap.get(`${String(row.kind)}:${receiptIdNum}`) : undefined
          const passThroughPayment = Boolean(row.payment && (row.payment.localPreview || row.payment.gcashSubmission || row.payment.mockGcashCheckout || row.payment.printingRefund || row.payment.printRequest || row.payment.openCharge))
          return { id: row.id, channel: row.channel, kind: row.kind, description: row.description,
            reference: row.reference, method: row.method, status: row.status, date: row.occurred_at,
            amountCentavos: Number(row.amount_centavos), principalCentavos: Number(row.principal_centavos), feeCentavos: Number(row.fee_centavos),
            receiptId: receiptIdNum,
            ...(delivery ? { receiptDeliveryId: delivery.deliveryId, receiptSentAt: delivery.sentAt, hasStaffProofImage: delivery.hasStaffProofImage } : {}),
            payment: row.payment ? (passThroughPayment ? row.payment : publicPayment({ ...row.payment, receipt_id: row.receipt_id })) : null }
        }),
        summary: {
          totalRecords: Number(s.total_records ?? 0),
          paidCount: Number(s.paid_count ?? 0),
          paidCentavos: Number(s.paid_centavos ?? 0),
          pendingCount: Number(s.pending_count ?? 0),
          pendingCentavos: Number(s.pending_centavos ?? 0),
          returnedCount: Number(s.returned_count ?? 0),
        },
        pagination: { page: filters.page, limit: filters.limit, total: Number(counts[0]?.total ?? 0) },
      }
    },
  }
}
