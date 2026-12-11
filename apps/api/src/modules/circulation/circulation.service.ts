import { localPaymentPreview } from '../payments/payments.preview.ts'
import { borrowerBalances, borrowerPaymentCredits } from '../payments/borrower-balances.ts'
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from '../../config/db.js'
import { requireOperationalService } from '../attendance/attendance-operations.service.ts'
import { db } from '../../config/db.js'
import { notifyReservationStatus } from '../reservations/reservation-notification.ts'
import { allocateWaitingRequests, createBookRequestService } from '../reservations/book-request.service.ts'
import {
  authorsAgg,
  currentDate,
} from '../../config/sql-dialect.js'
import { HttpError } from '../../core/http-error.ts'
import { evaluateLoanFine, loanFineReviewToken, type OverdueFineBreakdown } from '../fines/loan-fine-breakdown.ts'
import { assertTokenMatchesEvaluation, evaluateCheckoutRules, signPreflightToken, sortedWarningCodes, throwFirstBlocker, type CheckoutEvaluationContext, type CheckoutFlow } from './circulation-preflight.ts'
import { createBorrowingPolicyService } from './borrowing-policy.service.ts'
import { isMaterialBorrowable, roleBookLimit } from './borrowing-policy.types.ts'
import { requireScheduledPickup } from '../reservations/borrowing-schedule-calendar.ts'
import { createRenewalService, type RenewalActor } from './renewal.service.ts'
import { borrowerEligibility, borrowingPolicy, requireEligible, requireLoanSlot, policyDueDate } from './desk-circulation.policy.ts'
import { prepareReturnedCopy } from './returned-copy-preparation.ts'
import { createCirculationCaseService, resolveLongOverdueCaseAtReturn } from './circulation-case.service.ts'
import { insertUserNotice, manilaTime, rolePath } from '../notifications/user-notices.ts'
import { notifyStaffRolesSafe } from '../notifications/transaction-notifications.ts'
import { localTimestamp } from '../attendance/attendance-intervals.ts'
import { positiveCirculationId, validateBorrowCart, validateCancellation, validateCheckout, validateHistoryQuery, validatePreflight, type BorrowCartInput } from './circulation.validation.ts'

const ACTIVE_LOANS = "('Pending','Borrowed','Overdue')"
/** Latest renewal decision per loan, read once per row (alias `lr`). */
const LAST_RENEWAL_JOIN = `LEFT JOIN LATERAL (
  SELECT rr.status, rr.decision_summary, rr.decided_at, rr.decision_source FROM loan_renewal_requests rr
   WHERE rr.transaction_id = bt.transaction_id ORDER BY rr.created_at DESC, rr.renewal_request_id DESC LIMIT 1
) lr ON true`
const LAST_RENEWAL_COLUMNS = `lr.status AS last_renewal_status, lr.decision_summary AS last_renewal_decision_summary,
  lr.decided_at AS last_renewal_at, lr.decision_source AS last_renewal_decision_source`
const ACTIVE_RESERVATIONS = "('pending','approved','ready_for_pickup')"
const WAITING_RESERVATIONS = "('pending','approved','ready_for_pickup')"

function loanTimestamp(column: string) {
  return `(${column} AT TIME ZONE 'Asia/Manila') AS ${column.split('.').pop()}`
}

type OperationalUser = RowDataPacket & {
  user_id: number; full_name: string; institutional_id: string; school_id: string
  role_name: string; account_status: string
}

/** Return sentence, then the saved late fine, then a recorded non-Good condition (D-07). Never the copy's prior condition. */
function returnedNoticeBody(title: string, returnedAt: Date, lateFine: number, condition?: string | null) {
  return [
    `${title} was returned on ${manilaTime(returnedAt)}.`,
    lateFine > 0 ? `Late fine: ₱${lateFine.toFixed(2)}.` : '',
    condition && condition !== 'Good' ? `Condition recorded: ${condition}.` : '',
  ].filter(Boolean).join(' ')
}

async function actorUserId(connection: PoolConnection, accountId: number) {
  const [rows] = await connection.execute<RowDataPacket[]>(
    'SELECT user_id FROM accounts WHERE account_id = ? AND user_id IS NOT NULL LIMIT 1 FOR UPDATE', [accountId],
  )
  return rows[0]?.user_id ? Number(rows[0].user_id) : null
}

async function findBorrower(connection: PoolConnection, userId: number | null, schoolId: string | null, forUpdate: boolean) {
  const [rows] = await connection.execute<OperationalUser[]>(
    `SELECT u.user_id, u.full_name, u.institutional_id, u.school_id,
            ro.role_name, u.account_status
       FROM users u INNER JOIN roles ro ON ro.role_id = u.role_id
      WHERE ${userId ? 'u.user_id = ?' : 'u.school_id = ?'} LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`, [userId ?? schoolId],
  )
  return rows[0] ?? null
}

async function lockBorrower(connection: PoolConnection, userId: number | null, schoolId: string | null) {
  const borrower = await findBorrower(connection, userId, schoolId, true)
  if (!borrower) throw new HttpError(404, 'CIRCULATION_BORROWER_NOT_FOUND', 'The borrower account was not found.')
  if (borrower.account_status !== 'Active') throw new HttpError(422, 'CIRCULATION_ACCOUNT_BLOCKED', 'This account is not active and cannot borrow materials.')
  return borrower
}

async function loadCheckoutEvaluationContext(
  connection: PoolConnection,
  input: { barcode: string; schoolId: string | null; userId: number | null; reservationId: number | null },
  flow: CheckoutFlow,
  borrowedAt: Date,
  forUpdate: boolean,
): Promise<CheckoutEvaluationContext> {
  const lockSuffix = forUpdate ? ` FOR UPDATE OF pc, t` : ''
  const loanLock = forUpdate ? ' FOR UPDATE' : ''
  const reservationLock = forUpdate ? ' FOR UPDATE' : ''
  const borrower = await findBorrower(connection, input.userId, input.schoolId, forUpdate)
  const [copyRows] = await connection.execute<RowDataPacket[]>(
    `SELECT pc.physical_copy_id, pc.title_id, pc.material_id, pc.accession_number, pc.barcode, pc.condition_status,
            pc.availability_status, pc.lifecycle_status, t.title, m.material_type
       FROM physical_copies pc INNER JOIN titles t ON t.title_id = pc.title_id LEFT JOIN materials m ON m.material_id = pc.material_id
      WHERE pc.barcode = ? LIMIT 1${lockSuffix}`, [input.barcode],
  )
  const copy = copyRows[0] ?? null
  let openLoan: CheckoutEvaluationContext['openLoan'] = null
  let queueHead: CheckoutEvaluationContext['queueHead'] = null
  let studentActiveTitleCount = 0
  let targetTitleAlreadyActive = false
  let borrowerActiveOrOverdueCount = 0
  if (copy) {
    const [openRows] = await connection.execute<RowDataPacket[]>(
      `SELECT transaction_id, user_id, transaction_status, request_group_id, reservation_id
         FROM borrow_transactions
        WHERE (physical_copy_id = ? OR material_id = ?) AND transaction_status IN ${ACTIVE_LOANS} AND lost_confirmed_at IS NULL
        ORDER BY transaction_id ASC LIMIT 1${loanLock}`,
      [copy.physical_copy_id, copy.material_id],
    )
    if (openRows[0]) {
      openLoan = {
        transactionId: Number(openRows[0].transaction_id),
        userId: Number(openRows[0].user_id),
        status: String(openRows[0].transaction_status),
        reservationId: openRows[0].reservation_id ? Number(openRows[0].reservation_id) : null,
        requestGroupId: openRows[0].request_group_id ? String(openRows[0].request_group_id) : null,
      }
    }
    const [queueRows] = await connection.execute<RowDataPacket[]>(
      `SELECT reservation_id, user_id, queue_position, reservation_status${', request_kind'} FROM reservations
        WHERE book_title_id = ? AND reservation_status IN ${WAITING_RESERVATIONS}
        ${'AND (assigned_physical_copy_id=? OR assigned_physical_copy_id IS NULL)'}
        ORDER BY ${'CASE WHEN assigned_physical_copy_id=? THEN 0 ELSE 1 END, '}queue_position ASC, reserved_at ASC, reservation_id ASC LIMIT 1${reservationLock}`,
      [copy.title_id,copy.physical_copy_id,copy.physical_copy_id],
    )
    if (queueRows[0]) {
      queueHead = {
        reservationId: Number(queueRows[0].reservation_id),
        userId: Number(queueRows[0].user_id),
        status: String(queueRows[0].reservation_status),
        requestKind: queueRows[0].request_kind ? String(queueRows[0].request_kind) : null,
      }
    }
  }
  if (borrower) {
    if (copy) {
      const [capacityRows] = await connection.execute<RowDataPacket[]>(
        `SELECT COUNT(DISTINCT activity.title_id) AS active_count, COUNT(*) FILTER (WHERE activity.title_id = ?) > 0 AS target_already_active FROM (
           SELECT pc_active.title_id FROM borrow_transactions bt INNER JOIN physical_copies pc_active ON pc_active.physical_copy_id = bt.physical_copy_id
            WHERE bt.user_id = ? AND bt.transaction_status IN ${ACTIVE_LOANS} AND bt.lost_confirmed_at IS NULL
           UNION ALL SELECT r.book_title_id FROM reservations r WHERE r.user_id = ? AND r.reservation_status IN ${ACTIVE_RESERVATIONS} AND r.book_title_id IS NOT NULL
         ) activity`, [copy.title_id, borrower.user_id, borrower.user_id],
      )
      studentActiveTitleCount = Number(capacityRows[0]?.active_count ?? 0)
      targetTitleAlreadyActive = Boolean(capacityRows[0]?.target_already_active)
    }
    const [activeLoanRows] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS active_count FROM borrow_transactions
        WHERE user_id = ? AND transaction_status IN ('Borrowed','Overdue') AND lost_confirmed_at IS NULL`,
      [borrower.user_id],
    )
    borrowerActiveOrOverdueCount = Number(activeLoanRows[0]?.active_count ?? 0)
  }
  const closedDates = await closedDateSet(connection, borrowedAt)
  return {
    flow,
    borrower: {
      found: Boolean(borrower),
      userId: borrower ? Number(borrower.user_id) : null,
      schoolId: borrower ? String(borrower.school_id) : null,
      name: borrower ? String(borrower.full_name) : null,
      role: borrower ? String(borrower.role_name) : null,
      accountStatus: borrower ? String(borrower.account_status) : null,
    },
    copy: {
      found: Boolean(copy),
      physicalCopyId: copy ? Number(copy.physical_copy_id) : null,
      barcode: copy ? String(copy.barcode) : null,
      accessionNumber: copy ? String(copy.accession_number) : null,
      title: copy ? String(copy.title) : null,
      condition: copy ? String(copy.condition_status) : null,
      availability: copy ? String(copy.availability_status) : null,
      lifecycleStatus: copy ? String(copy.lifecycle_status) : null,
      materialId: copy?.material_id ? Number(copy.material_id) : null,
      materialType: copy?.material_type ? String(copy.material_type) : null,
      titleId: copy ? Number(copy.title_id) : null,
    },
    openLoan,
    queueHead,
    selectedReservationId: input.reservationId,
    studentActiveTitleCount,
    targetTitleAlreadyActive,
    borrowerActiveOrOverdueCount,
    borrowedAt,
    closedDates,
  }
}

async function closedDateSet(connection: PoolConnection, borrowedAt: Date) {
  const horizon = new Date(borrowedAt); horizon.setDate(horizon.getDate() + 31)
  const [rows] = await connection.execute<RowDataPacket[]>(
    'SELECT closed_date FROM library_closed_days WHERE closed_date > DATE(?) AND closed_date <= DATE(?)', [borrowedAt, horizon],
  )
  return new Set(rows.map((row) => {
    const value = row.closed_date
    if (value instanceof Date) {
      const year = value.getFullYear(); const month = String(value.getMonth() + 1).padStart(2, '0'); const day = String(value.getDate()).padStart(2, '0')
      return `${year}-${month}-${day}`
    }
    return String(value).slice(0, 10)
  }))
}

async function compactQueue(connection: PoolConnection, titleId: number, removedPosition: number) {
  const [result] = await connection.execute<ResultSetHeader>(
    `UPDATE reservations SET queue_position = queue_position - 1, updated_at = NOW()
      WHERE book_title_id = ? AND reservation_status IN ${WAITING_RESERVATIONS} AND queue_position > ?`,
    [titleId, removedPosition],
  )
  return result.affectedRows
}

export function createCirculationService(database: Pool = db, clock: () => Date = () => new Date()) {
  const policyService = createBorrowingPolicyService(database, clock)
  const renewalService = createRenewalService(database, clock)
  const caseService = createCirculationCaseService(database, clock)
  async function refreshRenewalBalances(rows: RowDataPacket[], owner?: {userId:number;accountId:number}) {
    if (database !== db || !localPaymentPreview) return
    const balances = new Map<number, Promise<Awaited<ReturnType<typeof borrowerBalances>>>>()
    for (const row of rows) {
      const userId = owner?.userId ?? Number(row.user_id)
      if (!userId) continue
      let balance = balances.get(userId)
      if (!balance) {
        const accountId = owner?.accountId ?? Number(row.account_id)
        balance = borrowerPaymentCredits(database,userId,accountId).then(credits=>borrowerBalances(database,userId,credits))
        balances.set(userId,balance)
      }
      const standing = await balance
      row.blocking_fines = standing.finesCentavos > 0 ? 1 : 0
      row.blocking_lost_charges = standing.replacementCentavos > 0 ? 1 : 0
    }
  }
  return {
    async cartState(accountIdValue: unknown) {
      const accountId = positiveCirculationId(accountIdValue, 'accountId')
      const [rows] = await database.execute<RowDataPacket[]>(`SELECT DISTINCT activity.title_id
        FROM accounts a JOIN (
          SELECT bt.user_id,pc.title_id FROM borrow_transactions bt
          JOIN physical_copies pc ON pc.physical_copy_id=bt.physical_copy_id
            OR (bt.physical_copy_id IS NULL AND pc.material_id=bt.material_id)
          WHERE bt.transaction_status IN ('Pending','Borrowed','Overdue') AND bt.lost_confirmed_at IS NULL
          UNION ALL
          SELECT r.user_id,COALESCE(r.book_title_id,pc.title_id) AS title_id FROM reservations r
          LEFT JOIN physical_copies pc ON pc.material_id=r.material_id
          WHERE r.reservation_status IN ('pending','approved','ready_for_pickup')
        ) activity ON activity.user_id=a.user_id
        WHERE a.account_id=? AND activity.title_id IS NOT NULL`,[accountId])
      const [accounts] = await database.execute<RowDataPacket[]>('SELECT user_id FROM accounts WHERE account_id=? LIMIT 1', [accountId])
      const userId = Number(accounts[0]?.user_id)
      if (!userId) throw new HttpError(422, 'CIRCULATION_PROFILE_NOT_LINKED', 'This login account is not linked to a circulation profile.')
      const credits = database === db ? await borrowerPaymentCredits(database, userId, accountId) : []
      const balance = await borrowerBalances(database, userId, credits)
      return {activeTitleIds:rows.map(row=>Number(row.title_id)), outstandingBalance:balance.totalCentavos / 100}
    },
    async myBooks(accountIdValue: unknown) {
      const accountId = positiveCirculationId(accountIdValue, 'accountId')
      const [identities] = await database.execute<RowDataPacket[]>('SELECT user_id FROM accounts WHERE account_id=? LIMIT 1', [accountId])
      if (!identities[0]?.user_id) throw new HttpError(422, 'CIRCULATION_PROFILE_NOT_LINKED', 'This login account is not linked to a circulation profile.')
      // Rank the entire owned history before selecting one row per title, independent of history pagination.
      const [rows] = await database.execute<RowDataPacket[]>(`SELECT * FROM (
        SELECT bt.transaction_id,${loanTimestamp('bt.borrowed_at')},${loanTimestamp('bt.due_at')},${loanTimestamp('bt.returned_at')},to_jsonb(bt)->'return_fine_breakdown' AS return_fine_breakdown,
          CASE WHEN bt.transaction_status='Borrowed' AND bt.due_at < ${"(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')"} THEN 'Overdue' ELSE bt.transaction_status END AS transaction_status,
          t.title_id,COALESCE(t.title,m.title) AS title,COALESCE(credits.author,m.author,'Unknown author') AS author,
          t.cover_image_path,pc.accession_number,COALESCE(pc.barcode,m.barcode) AS barcode,
          ROW_NUMBER() OVER (PARTITION BY COALESCE(pc.title_id,-m.material_id) ORDER BY bt.borrowed_at DESC,bt.transaction_id DESC) AS title_rank
        FROM borrow_transactions bt JOIN materials m ON m.material_id=bt.material_id
        LEFT JOIN physical_copies pc ON pc.physical_copy_id=bt.physical_copy_id OR (bt.physical_copy_id IS NULL AND pc.material_id=bt.material_id)
        LEFT JOIN titles t ON t.title_id=pc.title_id
        LEFT JOIN (SELECT a.title_id,${authorsAgg('a')} AS author FROM authors a GROUP BY a.title_id) credits ON credits.title_id=t.title_id
        WHERE bt.user_id=? AND bt.borrowed_at IS NOT NULL AND bt.transaction_status IN ('Borrowed','Overdue','Returned','Lost')
      ) collection WHERE title_rank=1 ORDER BY borrowed_at DESC,transaction_id DESC`, [Number(identities[0].user_id)])
      return { items: rows.map(row => ({ transactionId:Number(row.transaction_id),titleId:row.title_id?Number(row.title_id):null,
        title:String(row.title),author:String(row.author),coverImagePath:row.cover_image_path??null,
        accessionNumber:row.accession_number??null,barcode:row.barcode??null,borrowDate:row.borrowed_at,
        dueDate:row.due_at,returnDate:row.returned_at,status:String(row.transaction_status),lostReportStatus:null,fineBreakdown:row.return_fine_breakdown??null })) }
    },
    async history(accountIdValue: unknown, query: Record<string, unknown>) {
      const accountId = positiveCirculationId(accountIdValue, 'accountId')
      const filters = validateHistoryQuery(query)
      const [identityRows] = await database.execute<RowDataPacket[]>('SELECT user_id, role FROM accounts WHERE account_id = ? LIMIT 1', [accountId])
      const identity = identityRows[0]
      if (!identity?.user_id) throw new HttpError(422, 'CIRCULATION_PROFILE_NOT_LINKED', 'This login account is not linked to a circulation profile.')
      const userId = Number(identity.user_id)
      const offset = (filters.page - 1) * filters.limit
      const [[rows], [countRows], [activityRows]] = await Promise.all([
        database.execute<RowDataPacket[]>(
          `SELECT bt.transaction_id, ${loanTimestamp('bt.borrowed_at')}, ${loanTimestamp('bt.due_at')}, ${loanTimestamp('bt.initial_due_at')}, ${loanTimestamp('bt.returned_at')}, to_jsonb(bt)->'return_fine_breakdown' AS return_fine_breakdown,
              (bt.due_at AT TIME ZONE 'Asia/Manila') AS due_at_utc, bt.renewal_count,
              CASE WHEN bt.transaction_status = 'Borrowed' AND bt.due_at < ${"(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')"} THEN 'Overdue' ELSE bt.transaction_status END AS transaction_status,
              t.title_id, COALESCE(t.title, m.title) AS title, COALESCE(credits.author, m.author, 'Unknown author') AS author,
              t.cover_image_path,
              pc.accession_number, COALESCE(pc.barcode, m.barcode) AS barcode,
              lbr.report_status AS lost_report_status, m.material_type, pc.condition_status,
              pc.lifecycle_status AS copy_lifecycle_status, t.lifecycle_status AS title_lifecycle_status,
              ${LAST_RENEWAL_COLUMNS},
              (SELECT COUNT(*) FROM reservations r WHERE r.book_title_id = t.title_id AND r.user_id <> bt.user_id AND r.reservation_status IN ('pending','approved','ready_for_pickup')) AS waiting_renewals,
              (SELECT COUNT(*) FROM fines f WHERE f.user_id = bt.user_id AND f.payment_status IN ('Accruing','Unpaid','Partially Paid') AND f.fine_amount > 0) AS blocking_fines,
              (SELECT COUNT(*) FROM lost_book_reports loss WHERE loss.user_id = bt.user_id AND loss.report_status = 'Confirmed' AND loss.payment_status = 'Unpaid' AND loss.charge_resolution IN ('Quoted','Book Price') AND loss.replacement_charge > 0) AS blocking_lost_charges,
              (SELECT COUNT(*) FROM lost_book_reports report WHERE report.transaction_id = bt.transaction_id AND report.report_status IN ('Pending','Confirmed')) AS blocking_lost_reports
             FROM borrow_transactions bt INNER JOIN materials m ON m.material_id = bt.material_id
             LEFT JOIN physical_copies pc ON pc.physical_copy_id = bt.physical_copy_id OR (bt.physical_copy_id IS NULL AND pc.material_id = bt.material_id)
             LEFT JOIN titles t ON t.title_id = pc.title_id
             LEFT JOIN lost_book_reports lbr ON lbr.transaction_id = bt.transaction_id
             LEFT JOIN (SELECT a.title_id, ${authorsAgg('a')} AS author FROM authors a GROUP BY a.title_id) credits ON credits.title_id = t.title_id
             ${LAST_RENEWAL_JOIN}
            WHERE bt.user_id = ? ORDER BY COALESCE(bt.borrowed_at, bt.created_at) DESC, bt.transaction_id DESC
            LIMIT ${filters.limit} OFFSET ${offset}`, [userId],
        ),
        database.execute<RowDataPacket[]>('SELECT COUNT(*) AS total FROM borrow_transactions WHERE user_id = ?', [userId]),
        database.execute<RowDataPacket[]>(
          `SELECT
             (SELECT COUNT(*) FROM borrow_transactions WHERE user_id = ? AND transaction_status IN ${ACTIVE_LOANS} AND lost_confirmed_at IS NULL) AS active_loans,
             (SELECT COUNT(*) FROM reservations WHERE user_id = ? AND reservation_status IN ${ACTIVE_RESERVATIONS}) AS active_reservations,
             (SELECT ${"MIN(due_at) AT TIME ZONE 'Asia/Manila'"} FROM borrow_transactions WHERE user_id = ? AND transaction_status IN ('Borrowed','Overdue') AND lost_confirmed_at IS NULL) AS next_due_at`,
          [userId, userId, userId],
        ),
      ])
      const activity = activityRows[0] ?? {}; const role = String(identity.role)
      const activeLoans = Number(activity.active_loans ?? 0); const activeReservations = Number(activity.active_reservations ?? 0)
      const total = Number(countRows[0]?.total ?? 0)
      const policy = await policyService.resolveActive(database, clock())
      const loanLimit = roleBookLimit(policy, role)
      let activeStackCount = activeLoans + activeReservations
      {
        const [commitments] = await database.execute<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM reservations r WHERE r.user_id=? AND r.reservation_status IN ${ACTIVE_RESERVATIONS} AND NOT EXISTS (SELECT 1 FROM borrow_transactions bt WHERE bt.reservation_id=r.reservation_id AND bt.transaction_status IN ${ACTIVE_LOANS} AND bt.lost_confirmed_at IS NULL)`, [userId])
        activeStackCount = activeLoans + Number(commitments[0]?.total ?? 0)
      }
      await refreshRenewalBalances(rows,{userId,accountId})
      const caseSummaries = await caseService.publicSummariesForTransactions(userId, rows.map((row) => Number(row.transaction_id)))
      return {
        summary: { role, activeLoans, activeReservations, activeStackCount,
          loanLimit, remainingLoanSlots: loanLimit == null ? null : Math.max(0, loanLimit - activeStackCount),
          nextDueAt: activity.next_due_at ?? null, dueCutoffLabel: 'See the exact due date and time for each loan', policyVersionId: policy.versionId },
        items: rows.map((row) => {
          const renewalCount = Number(row.renewal_count ?? 0)
          const status = String(row.transaction_status)
          const dueAt = row.due_at_utc ? new Date(row.due_at_utc) : null
          const canRequestRenewal = status === 'Borrowed'
            && dueAt !== null
            && (!policy.blockRenewalIfOverdue || clock() < dueAt)
            && renewalCount < policy.maxRenewals
            && isMaterialBorrowable(policy, String(row.material_type))
            && !['Lost','Damaged','For Repair'].includes(String(row.condition_status))
            && row.copy_lifecycle_status !== 'Archived'
            && row.title_lifecycle_status !== 'Archived'
            && (!policy.blockRenewalIfReserved || Number(row.waiting_renewals ?? 0) === 0)
            && (!policy.blockRenewalIfUnpaidFines || Number(row.blocking_fines ?? 0) === 0)
            && Number(row.blocking_lost_charges ?? 0) === 0
            && Number(row.blocking_lost_reports ?? 0) === 0
          return {
            transactionId: Number(row.transaction_id), titleId: row.title_id ? Number(row.title_id) : null,
            title: row.title ?? 'Catalog title unavailable', author: row.author,
            coverImagePath: row.cover_image_path ? String(row.cover_image_path) : null,
            accessionNumber: row.accession_number ?? null, barcode: row.barcode ?? null,
            borrowDate: row.borrowed_at, initialDueAt: row.initial_due_at ?? row.due_at, dueDate: row.due_at,
            returnDate: row.returned_at, status, lostReportStatus: row.lost_report_status ? String(row.lost_report_status) : null,
            fineBreakdown: row.return_fine_breakdown ?? null,
            renewalCount, maxRenewals: policy.maxRenewals,
            remainingRenewals: Math.max(0, policy.maxRenewals - renewalCount),
            lastRenewalStatus: row.last_renewal_status ? String(row.last_renewal_status) : null,
            lastRenewalDecisionSummary: row.last_renewal_decision_summary ? String(row.last_renewal_decision_summary) : null,
            lastRenewalAt: row.last_renewal_at ?? null,
            lastRenewalDecisionSource: row.last_renewal_decision_source ? String(row.last_renewal_decision_source) : null,
            canRequestRenewal,
            caseSummary: caseSummaries.get(Number(row.transaction_id)) ?? null,
          }
        }),
        pagination: { page: filters.page, limit: filters.limit, total, totalPages: Math.ceil(total / filters.limit) },
      }
    },

    async submitBorrowRequest(accountIdValue: unknown, body: unknown | BorrowCartInput) {
      const accountId = positiveCirculationId(accountIdValue, 'accountId')
      const input = validateBorrowCart(body)
      return createBookRequestService(database,clock).submitCart(accountId,input.titleIds,
        input.requestId ?? (body && typeof body==='object' ? (body as Record<string,unknown>).requestId : undefined),
        input.copyByTitleId)
    },

    async cancelRequest(actorValue: unknown, transactionIdValue: unknown, body: unknown) {
      const actor = actorValue && typeof actorValue === 'object' ? actorValue as { accountId?: unknown; role?: unknown } : {}
      const actorAccountId = positiveCirculationId(actor.accountId, 'actorAccountId')
      const actorRole = String(actor.role ?? '')
      if (!['Student', 'Faculty', 'Librarian', 'Staff'].includes(actorRole)) {
        throw new HttpError(403, 'CIRCULATION_CANCEL_FORBIDDEN', 'Your role cannot cancel borrowing requests.')
      }
      const transactionId = positiveCirculationId(transactionIdValue, 'transactionId')
      {
        const [linked]=await database.execute<RowDataPacket[]>('SELECT reservation_id FROM borrow_transactions WHERE transaction_id=?',[transactionId])
        if(linked[0]?.reservation_id) {
          const r=await createBookRequestService(database,clock).cancel(actorAccountId,linked[0].reservation_id,['Librarian','Staff'].includes(actorRole))
          return {transactionId,status:'Cancelled' as const,requestStatus:r.status}
        }
      }
      const input = validateCancellation(body)
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const cancellingUserId = await actorUserId(connection, actorAccountId)
        const [rows] = await connection.execute<RowDataPacket[]>(
          `SELECT bt.transaction_id, bt.user_id, bt.material_id, bt.physical_copy_id,
                  bt.transaction_status, pc.title_id, pc.condition_status, pc.lifecycle_status,
                  COALESCE(t.title, m.title) AS title
             FROM borrow_transactions bt
             INNER JOIN materials m ON m.material_id = bt.material_id
             LEFT JOIN physical_copies pc
               ON pc.physical_copy_id = bt.physical_copy_id
               OR (bt.physical_copy_id IS NULL AND pc.material_id = bt.material_id)
             LEFT JOIN titles t ON t.title_id = pc.title_id
            WHERE bt.transaction_id = ?
            LIMIT 1 FOR UPDATE OF bt, m`,
          [transactionId],
        )
        const request = rows[0]
        if (!request) throw new HttpError(404, 'BORROW_REQUEST_NOT_FOUND', 'The pending borrow request was not found.')
        const staffOverride = ['Librarian', 'Staff'].includes(actorRole)
        if (!staffOverride && (!cancellingUserId || Number(request.user_id) !== cancellingUserId)) {
          throw new HttpError(403, 'BORROW_REQUEST_NOT_OWNED', 'You can cancel only your own pending borrow request.')
        }
        if (String(request.transaction_status) !== 'Pending') {
          throw new HttpError(422, 'BORROW_REQUEST_CANCELLATION_INVALID', 'Only a pending counter-claim request can be cancelled.')
        }

        const [reservationRows] = await connection.execute<RowDataPacket[]>(
          `SELECT reservation_id FROM reservations
            WHERE (assigned_physical_copy_id = ? OR material_id = ?)
              AND reservation_status IN ${ACTIVE_RESERVATIONS}
            LIMIT 1 FOR UPDATE`,
          [request.physical_copy_id, request.material_id],
        )
        const copyUsable = request.lifecycle_status === 'Active'
          && !['Lost', 'Damaged', 'For Repair'].includes(String(request.condition_status))
        let copyAvailability = reservationRows.length ? 'Reserved' : copyUsable ? 'Available' : 'Unavailable'
        const cancelledAt = clock()

        await connection.execute(
          `UPDATE borrow_transactions
              SET transaction_status = 'Cancelled', cancelled_at = (?::timestamptz AT TIME ZONE 'Asia/Manila'), cancelled_by_user_id = ?,
                  cancellation_reason = ?, updated_at = NOW()
            WHERE transaction_id = ?`,
          [cancelledAt, cancellingUserId, input.reason, transactionId],
        )
        if (request.physical_copy_id) {
          await connection.execute(
            'UPDATE physical_copies SET availability_status = ?, row_version = row_version + 1, updated_at = NOW() WHERE physical_copy_id = ?',
            [copyAvailability, request.physical_copy_id],
          )
        }
        await connection.execute(
          'UPDATE materials SET availability_status = ?, updated_at = NOW() WHERE material_id = ?',
          [copyAvailability, request.material_id],
        )
        if (!reservationRows.length && copyUsable && request.title_id) {
          const assigned = await allocateWaitingRequests(connection, Number(request.title_id), cancelledAt)
          if (assigned.length > 0) copyAvailability = 'Reserved'
        }
        await connection.execute(
          `INSERT INTO admin_notifications
             (event_type, actor_user_id, borrow_transaction_id, book_title_id, message_title, message_body)
           VALUES ('borrow_request_cancelled', ?, ?, ?, 'Borrow request cancelled', ?)`,
          [cancellingUserId, transactionId, request.title_id ?? null,
            `${request.title} pending claim was cancelled by ${actorRole}.`],
        )
        await connection.commit()
        return { transactionId, status: 'Cancelled' as const, copyAvailability, cancelledAt }
      } catch (error) {
        await connection.rollback()
        throw error
      } finally {
        connection.release()
      }
    },

    async monitor(query: Record<string, unknown>) {
      const filters = validateHistoryQuery(query); const offset = (filters.page - 1) * filters.limit
      const policy = await policyService.resolveActive(database, clock())
      const fromSql = `FROM borrow_transactions bt INNER JOIN users u ON u.user_id = bt.user_id
        INNER JOIN roles ro ON ro.role_id = u.role_id INNER JOIN materials m ON m.material_id = bt.material_id
        LEFT JOIN accounts acc ON acc.user_id = bt.user_id
        LEFT JOIN physical_copies pc ON pc.physical_copy_id = bt.physical_copy_id OR (bt.physical_copy_id IS NULL AND pc.material_id = bt.material_id)
        LEFT JOIN titles t ON t.title_id = pc.title_id`
      const [[rows], [summaryRows], [countRows]] = await Promise.all([
        database.execute<RowDataPacket[]>(
          `SELECT bt.transaction_id, bt.reservation_id, bt.user_id, acc.account_id, u.full_name, u.school_id, ro.role_name, u.account_status AS user_account_status,
             acc.account_status AS normalized_account_status, COALESCE(t.title, m.title) AS title,
             pc.accession_number, COALESCE(pc.barcode, m.barcode) AS barcode, bt.created_at AS requested_at,
             ${loanTimestamp('bt.borrowed_at')}, ${loanTimestamp('bt.due_at')}, ${loanTimestamp('bt.initial_due_at')}, ${loanTimestamp('bt.returned_at')}, to_jsonb(bt)->'return_fine_breakdown' AS return_fine_breakdown,
             (bt.due_at AT TIME ZONE 'Asia/Manila') AS due_at_utc, bt.renewal_count,
             m.material_type, pc.condition_status, pc.lifecycle_status AS copy_lifecycle_status,
             t.lifecycle_status AS title_lifecycle_status,
             ${LAST_RENEWAL_COLUMNS},
             (SELECT COUNT(*) FROM reservations r WHERE r.book_title_id = t.title_id AND r.user_id <> bt.user_id AND r.reservation_status IN ('pending','approved','ready_for_pickup')) AS waiting_renewals,
             (SELECT COUNT(*) FROM fines f WHERE f.user_id = bt.user_id AND f.payment_status IN ('Accruing','Unpaid','Partially Paid') AND f.fine_amount > 0) AS blocking_fines,
             (SELECT COUNT(*) FROM lost_book_reports loss WHERE loss.user_id = bt.user_id AND loss.report_status = 'Confirmed' AND loss.payment_status = 'Unpaid' AND loss.charge_resolution IN ('Quoted','Book Price') AND loss.replacement_charge > 0) AS blocking_lost_charges,
             (SELECT COUNT(*) FROM lost_book_reports report WHERE report.transaction_id = bt.transaction_id AND report.report_status IN ('Pending','Confirmed')) AS blocking_lost_reports,
             CASE WHEN bt.lost_confirmed_at IS NOT NULL OR bt.transaction_status = 'Lost' THEN 'Lost' WHEN bt.reported_lost_at IS NOT NULL AND bt.transaction_status IN ('Borrowed', 'Overdue') THEN 'Reported lost' WHEN bt.transaction_status = 'Borrowed' AND bt.due_at < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila') THEN 'Overdue' ELSE bt.transaction_status END AS transaction_status
           ${fromSql} ${LAST_RENEWAL_JOIN} ORDER BY CASE (CASE WHEN bt.lost_confirmed_at IS NOT NULL OR bt.transaction_status = 'Lost' THEN 'Lost' WHEN bt.reported_lost_at IS NOT NULL AND bt.transaction_status IN ('Borrowed', 'Overdue') THEN 'Reported lost' WHEN bt.transaction_status = 'Borrowed' AND bt.due_at < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila') THEN 'Overdue' ELSE bt.transaction_status END) WHEN 'Overdue' THEN 1 WHEN 'Reported lost' THEN 2 WHEN 'Borrowed' THEN 3 WHEN 'Pending' THEN 4 WHEN 'Returned' THEN 5 ELSE 6 END, bt.due_at ASC, bt.transaction_id DESC LIMIT ${filters.limit} OFFSET ${offset}`,
        ),
        database.execute<RowDataPacket[]>(
            `SELECT ${`COUNT(*) FILTER (WHERE transaction_status='Pending' AND lost_confirmed_at IS NULL AND NOT EXISTS (
                   SELECT 1 FROM reservations r WHERE r.reservation_id=borrow_transactions.reservation_id
                   AND (r.reservation_status='ready_for_pickup' OR (r.request_kind='CartHandover' AND r.reservation_status='approved'))))
                 + (SELECT COUNT(*) FROM reservations WHERE reservation_status='ready_for_pickup' OR (request_kind='CartHandover' AND reservation_status='approved'))`} AS pending_claims,
             ${`COUNT(*) FILTER (WHERE transaction_status = 'Borrowed' AND lost_confirmed_at IS NULL AND due_at >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila'))`} AS active_loans,
             ${`COUNT(*) FILTER (WHERE lost_confirmed_at IS NULL AND (transaction_status = 'Overdue' OR (transaction_status = 'Borrowed' AND due_at < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila'))))`} AS overdue_loans,
             ${`COUNT(*) FILTER (WHERE transaction_status = 'Returned' AND DATE(returned_at) = ${currentDate()})`} AS returned_today,
             ${`COUNT(*) FILTER (WHERE transaction_status IN ('Borrowed','Overdue') AND lost_confirmed_at IS NULL AND DATE(due_at) = ${currentDate()})`} AS due_today FROM borrow_transactions`,
        ),
        database.execute<RowDataPacket[]>('SELECT COUNT(*) AS total FROM borrow_transactions'),
      ])
      const [readyRequests] = await database.execute<RowDataPacket[]>(`SELECT r.reservation_id,r.request_kind,r.reservation_status,r.user_id,u.full_name,u.school_id,u.user_role,t.title,pc.barcode,pc.accession_number,(r.reserved_at AT TIME ZONE 'Asia/Manila') AS reserved_at,(r.pickup_deadline AT TIME ZONE 'Asia/Manila') AS pickup_deadline
        FROM reservations r JOIN users u ON u.user_id=r.user_id JOIN titles t ON t.title_id=r.book_title_id
        JOIN physical_copies pc ON pc.physical_copy_id=r.assigned_physical_copy_id
        WHERE r.reservation_status='ready_for_pickup' OR (r.request_kind='CartHandover' AND r.reservation_status='approved')
        ORDER BY CASE WHEN r.reservation_status='ready_for_pickup' THEN 0 ELSE 1 END, r.pickup_deadline, r.reservation_id LIMIT 100`)
      await refreshRenewalBalances(rows)
      const summary = summaryRows[0] ?? {}; const total = Number(countRows[0]?.total ?? 0)
      return {
        summary: { pendingClaims: Number(summary.pending_claims ?? 0), activeLoans: Number(summary.active_loans ?? 0), overdueLoans: Number(summary.overdue_loans ?? 0), returnedToday: Number(summary.returned_today ?? 0), dueToday: Number(summary.due_today ?? 0) },
        requests: readyRequests.map(row => ({requestKind:row.request_kind,reservationStatus:String(row.reservation_status),reservationId:Number(row.reservation_id),userName:row.full_name,schoolId:row.school_id,role:row.user_role,title:row.title,barcode:row.barcode,accessionNumber:row.accession_number,requestedAt:row.reserved_at,pickupDeadline:row.pickup_deadline})),
        items: rows.map((row) => {
          const renewalCount = Number(row.renewal_count ?? 0)
          const status = String(row.transaction_status)
          const dueAt = row.due_at_utc ? new Date(row.due_at_utc) : null
          const canRequestRenewal = status === 'Borrowed'
            && dueAt !== null
            && (!policy.blockRenewalIfOverdue || clock() < dueAt)
            && row.user_account_status === 'Active'
            && row.normalized_account_status === 'Active'
            && renewalCount < policy.maxRenewals
            && isMaterialBorrowable(policy, String(row.material_type))
            && !['Lost','Damaged','For Repair'].includes(String(row.condition_status))
            && row.copy_lifecycle_status !== 'Archived'
            && row.title_lifecycle_status !== 'Archived'
            && (!policy.blockRenewalIfReserved || Number(row.waiting_renewals ?? 0) === 0)
            && (!policy.blockRenewalIfUnpaidFines || Number(row.blocking_fines ?? 0) === 0)
            && Number(row.blocking_lost_charges ?? 0) === 0
            && Number(row.blocking_lost_reports ?? 0) === 0
          return {
            transactionId: Number(row.transaction_id), reservationId: row.reservation_id == null ? null : Number(row.reservation_id),
            userName: row.full_name, schoolId: row.school_id, role: row.role_name, title: row.title, accessionNumber: row.accession_number ?? null,
            barcode: row.barcode, requestedAt: row.requested_at, borrowDate: row.borrowed_at,
            initialDueAt: row.initial_due_at ?? row.due_at, dueDate: row.due_at,
            returnDate: row.returned_at, status, renewalCount, maxRenewals: policy.maxRenewals, fineBreakdown: row.return_fine_breakdown ?? null,
            remainingRenewals: Math.max(0, policy.maxRenewals - renewalCount),
            lastRenewalStatus: row.last_renewal_status ? String(row.last_renewal_status) : null,
            lastRenewalDecisionSummary: row.last_renewal_decision_summary ? String(row.last_renewal_decision_summary) : null,
            lastRenewalAt: row.last_renewal_at ?? null,
            lastRenewalDecisionSource: row.last_renewal_decision_source ? String(row.last_renewal_decision_source) : null,
            canRequestRenewal,
          }
        }),
        pagination: { page: filters.page, limit: filters.limit, total, totalPages: Math.ceil(total / filters.limit) },
      }
    },

    async preflightCheckout(actorAccountIdValue: unknown, body: unknown) {
      const actorAccountId = positiveCirculationId(actorAccountIdValue, 'actorAccountId')
      const input = validatePreflight(body)
      const connection = await database.getConnection()
      try {
        const borrowedAt = clock()
        const policy = await policyService.resolveActive(connection, borrowedAt)
        const context = await loadCheckoutEvaluationContext(connection, input, input.flow, borrowedAt, false)
        const evaluation = evaluateCheckoutRules(context, policy)
        const payload = {
          decision: evaluation.decision,
          expiresAt: null as string | null,
          borrower: context.borrower.found ? {
            userId: context.borrower.userId,
            schoolId: context.borrower.schoolId,
            name: context.borrower.name,
            role: context.borrower.role,
          } : null,
          copy: context.copy.found ? {
            physicalCopyId: context.copy.physicalCopyId,
            barcode: context.copy.barcode,
            accessionNumber: context.copy.accessionNumber,
            title: context.copy.title,
            condition: context.copy.condition,
            availability: context.copy.availability,
          } : null,
          dueAt: await policyDueDate(connection, borrowedAt, await borrowingPolicy(connection, borrowedAt)),
          policyVersionId: policy.versionId,
          policyDisplayName: `Policy ${policy.versionId}`,
          policyEffectiveOn: policy.effectiveOn,
          dueCutoffLabel: 'See the exact due date and time for each loan',
          blockers: evaluation.blockers.map(({ code, message }) => ({ code, message })),
          warnings: evaluation.warnings.map(({ code, message }) => ({ code, message })),
          alerts: evaluation.alerts.map(({ code, message }) => ({ code, message })),
          preflightToken: null as string | null,
        }
        if (evaluation.decision !== 'blocked' && context.borrower.userId && context.copy.physicalCopyId) {
          const signed = signPreflightToken({
            accountId: actorAccountId,
            borrowerUserId: context.borrower.userId,
            physicalCopyId: context.copy.physicalCopyId,
            reservationId: evaluation.fulfilledReservationId,
            flow: input.flow,
            warningCodes: sortedWarningCodes(evaluation.warnings),
            policyVersionId: policy.versionId,
          })
          payload.preflightToken = signed.token
          payload.expiresAt = signed.expiresAt.toISOString()
        }
        return payload
      } finally {
        connection.release()
      }
    },

    async confirmCheckout(actorAccountIdValue: unknown, body: unknown, requirePendingDeskClaim = false) {
      const actorAccountId = positiveCirculationId(actorAccountIdValue, 'actorAccountId'); const input = validateCheckout(body)
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        await requireOperationalService(connection,'Borrowing',clock())
        const processedByUserId = await actorUserId(connection, actorAccountId)
        const borrower = await lockBorrower(connection, input.userId, input.schoolId)
        const deskEligibility = await borrowerEligibility(connection,Number(borrower.user_id),clock())
        if(deskEligibility)requireEligible(deskEligibility)
        const [copyRows] = await connection.execute<RowDataPacket[]>(
          `SELECT pc.physical_copy_id, pc.title_id, pc.material_id, pc.accession_number, pc.barcode, pc.condition_status,
                  pc.availability_status, pc.lifecycle_status, t.title, t.lifecycle_status AS title_status, t.record_type, m.material_type
             FROM physical_copies pc INNER JOIN titles t ON t.title_id = pc.title_id LEFT JOIN materials m ON m.material_id = pc.material_id
            WHERE pc.barcode = ? LIMIT 1 FOR UPDATE${' OF pc, t'}`, [input.barcode],
        )
        const copy = copyRows[0]
        if (!copy || copy.lifecycle_status !== 'Active') throw new HttpError(404, 'CIRCULATION_COPY_NOT_FOUND', 'No active physical copy matches this barcode.')
        if (copy.material_type && copy.material_type !== 'Book') throw new HttpError(422, 'RESEARCH_VIEW_ONLY', 'Research and thesis records cannot be borrowed.')
        if (!copy.material_id) throw new HttpError(422, 'CIRCULATION_COPY_NOT_LINKED', 'This copy is not linked to the circulation material ledger.')
        {
          const [uses]=await connection.execute<RowDataPacket[]>('SELECT use_id FROM in_library_uses WHERE physical_copy_id=? AND ended_at IS NULL',[copy.physical_copy_id])
          const [rules]=await connection.execute<RowDataPacket[]>('SELECT is_borrowable FROM borrowing_policy_material_rules WHERE borrowing_policy_version_id=? AND material_type=?',[deskEligibility!.policy.borrowing_policy_version_id,copy.material_type])
          if(copy.title_status!=='Active'||copy.record_type!=='Book'||!rules[0]?.is_borrowable)throw new HttpError(422,'RESEARCH_VIEW_ONLY','This material is not eligible for take-home borrowing.')
          const allowDamagedOverride = String(copy.condition_status) === 'Damaged' && Boolean(input.preflightToken && input.overrideReason)
          if(uses.length||String(copy.condition_status)==='Lost'||(String(copy.condition_status)==='Damaged'&&!allowDamagedOverride))throw new HttpError(422,'CIRCULATION_COPY_UNAVAILABLE','This copy is in use or requires condition assessment.')
          await requireLoanSlot(connection,Number(borrower.user_id),Number(copy.physical_copy_id),deskEligibility!.limit)
        }
        if (String(copy.condition_status) === 'Lost' || copy.availability_status === 'Unavailable') throw new HttpError(422, 'CIRCULATION_COPY_UNAVAILABLE', 'This physical copy is unavailable for checkout.')
        const [openRows] = await connection.execute<RowDataPacket[]>(
          `SELECT transaction_id, user_id, transaction_status, request_group_id, reservation_id
             FROM borrow_transactions
            WHERE (physical_copy_id = ? OR material_id = ?) AND transaction_status IN ${ACTIVE_LOANS} AND lost_confirmed_at IS NULL
            ORDER BY transaction_id ASC LIMIT 1 FOR UPDATE`,
          [copy.physical_copy_id, copy.material_id],
        )
        const pendingClaim = openRows[0]?.transaction_status === 'Pending' ? openRows[0] : null
        if (openRows[0] && !pendingClaim) throw new HttpError(422, 'CIRCULATION_COPY_ALREADY_BORROWED', 'This physical copy already has an active borrowing transaction.')
        if (pendingClaim && Number(pendingClaim.user_id) !== Number(borrower.user_id)) {
          throw new HttpError(422, 'CIRCULATION_COPY_PENDING_FOR_ANOTHER_USER', 'This copy is held for another user’s pending claim request.')
        }
        const [queueRows] = await connection.execute<RowDataPacket[]>(
          `SELECT reservation_id, user_id, queue_position, reservation_status${', request_kind'} FROM reservations
            WHERE book_title_id = ? AND reservation_status IN ${WAITING_RESERVATIONS}
            ${'AND (assigned_physical_copy_id=? OR assigned_physical_copy_id IS NULL)'}
            ORDER BY ${'CASE WHEN assigned_physical_copy_id=? THEN 0 ELSE 1 END, '}queue_position ASC, reserved_at ASC, reservation_id ASC LIMIT 1 FOR UPDATE`,
          [copy.title_id,copy.physical_copy_id,copy.physical_copy_id],
        )
        const queueHead = queueRows[0]
        {
          const [own]=await connection.execute<RowDataPacket[]>(`SELECT assigned_physical_copy_id FROM reservations WHERE user_id=? AND book_title_id=? AND reservation_status IN ${ACTIVE_RESERVATIONS}`,[borrower.user_id,copy.title_id])
          if(own.length && Number(own[0].assigned_physical_copy_id)!==Number(copy.physical_copy_id)) throw new HttpError(422,'DESK_REQUEST_COPY_MISMATCH','Scan the copy assigned to this book request.')
        }
        let ownClaimReservationId: number | null = null
        if(queueHead&&Number(queueHead.user_id)===Number(borrower.user_id)){
          const [claimRows]=await connection.execute<RowDataPacket[]>('SELECT assigned_physical_copy_id,pickup_deadline,request_kind,(pickup_deadline AT TIME ZONE \'Asia/Manila\') AS pickup_deadline_manila,to_jsonb(reservations)->>\'scheduled_pickup_date\' AS scheduled_pickup_date FROM reservations WHERE reservation_id=?',[queueHead.reservation_id])
          const claim=claimRows[0]
          const claimDeadline=claim?.pickup_deadline_manila??claim?.pickup_deadline
          const scheduledDeadline=claim?await requireScheduledPickup(connection,claim,clock()):null
          const deadlineNotExpired = !claimDeadline || (scheduledDeadline?.getTime() ?? localTimestamp(claimDeadline)) > clock().getTime()
          const readyReservation=queueHead.reservation_status==='ready_for_pickup'&&Boolean(claimDeadline)&&deadlineNotExpired
          if(Number(claim?.assigned_physical_copy_id)!==Number(copy.physical_copy_id)||!readyReservation)throw new HttpError(422,'CIRCULATION_RESERVATION_CLAIM_NOT_READY','This copy is not ready for pickup or its pickup deadline has expired.')
          ownClaimReservationId = Number(queueHead.reservation_id)
        }
        if (requirePendingDeskClaim && !pendingClaim) {
          throw new HttpError(422, 'CIRCULATION_PENDING_CLAIM_NOT_FOUND', 'This borrower and barcode do not match a pending counter claim.')
        }
        if (requirePendingDeskClaim && pendingClaim?.reservation_id && (!queueHead
          || Number(queueHead.reservation_id) !== Number(pendingClaim.reservation_id)
          || queueHead.reservation_status !== 'ready_for_pickup')) {
          throw new HttpError(422, 'CIRCULATION_RESERVATION_CLAIM_NOT_READY', 'The linked reservation is not ready for physical pickup verification.')
        }
        if (queueHead && Number(queueHead.user_id) !== Number(borrower.user_id)) throw new HttpError(422, 'CIRCULATION_QUEUE_PRIORITY_LOCKED', 'This title is reserved for the first user in the waiting queue.')
        if (input.reservationId && (!queueHead || Number(queueHead.reservation_id) !== input.reservationId)) throw new HttpError(422, 'CIRCULATION_RESERVATION_NOT_FIRST', 'The selected reservation is not currently first in the queue.')
        {
          const [duplicates] = await connection.execute<RowDataPacket[]>(
            `SELECT reservation_id::text AS id FROM reservations
              WHERE user_id=? AND book_title_id=? AND reservation_status IN ${ACTIVE_RESERVATIONS}
                AND reservation_id IS DISTINCT FROM ?
             UNION ALL SELECT bt.transaction_id::text AS id FROM borrow_transactions bt
              JOIN physical_copies pc ON pc.physical_copy_id=bt.physical_copy_id
              WHERE bt.user_id=? AND pc.title_id=? AND bt.transaction_status IN ${ACTIVE_LOANS} AND bt.lost_confirmed_at IS NULL
                AND NOT (bt.transaction_status='Pending' AND bt.physical_copy_id=? AND bt.user_id=?)`,
            [borrower.user_id, copy.title_id, ownClaimReservationId, borrower.user_id, copy.title_id, copy.physical_copy_id, borrower.user_id],
          )
          if (duplicates.length) {
            throw new HttpError(422, 'BOOK_ALREADY_IN_ACCOUNT', 'You already have this title in a book request or active loan.')
          }
        }
        {
          const [limitRows] = await connection.execute<RowDataPacket[]>(
            'SELECT max_borrowable_copies FROM titles WHERE title_id = ? LIMIT 1',
            [copy.title_id],
          )
          const maxBorrowable = limitRows[0]?.max_borrowable_copies == null ? null : Number(limitRows[0].max_borrowable_copies)
          if (maxBorrowable !== null) {
            const [borrowedRows] = await connection.execute<RowDataPacket[]>(
              `SELECT COUNT(*) AS count FROM physical_copies
                WHERE title_id = ? AND lifecycle_status = 'Active' AND availability_status = 'Borrowed'`,
              [copy.title_id],
            )
            if (Number(borrowedRows[0]?.count ?? 0) >= maxBorrowable) {
              throw new HttpError(
                422,
                'TITLE_BORROW_LIMIT_REACHED',
                `This title has reached its borrowable copy limit (${maxBorrowable} copies currently borrowed). Remaining copies are reserved for in-library reading.`,
              )
            }
          }
        }
        const borrowedAt = clock()
        const policy = await policyService.resolveActive(connection, borrowedAt)
        const flow: CheckoutFlow = requirePendingDeskClaim ? 'claim' : 'walk_in'
        const context = await loadCheckoutEvaluationContext(connection, input, flow, borrowedAt, true)
        const evaluation = evaluateCheckoutRules(context, policy)
        if (evaluation.decision === 'blocked') throwFirstBlocker(evaluation, roleBookLimit(policy, context.borrower.role))
        const confirmation = assertTokenMatchesEvaluation({
          token: input.preflightToken, overrideReason: input.overrideReason, accountId: actorAccountId,
          borrowerUserId: Number(borrower.user_id), physicalCopyId: Number(copy.physical_copy_id),
          reservationId: evaluation.fulfilledReservationId, flow, evaluation, activePolicyVersionId: policy.versionId,
        })
        const dueAt = deskEligibility ? await policyDueDate(connection, borrowedAt, deskEligibility.policy) : evaluation.dueAt
        let transactionId: number
        if (pendingClaim) {
          transactionId = Number(pendingClaim.transaction_id)
          await connection.execute(
            `UPDATE borrow_transactions
                SET processed_by_user_id = ?, borrowed_at = ?, due_at = ?, initial_due_at = ?, borrowing_policy_version_id = ?, transaction_status = 'Borrowed', updated_at = NOW()
              WHERE transaction_id = ?`,
            [processedByUserId, borrowedAt, dueAt, dueAt, policy.versionId, transactionId],
          )
        } else {
          const [insert] = await connection.execute<ResultSetHeader>(
            `INSERT INTO borrow_transactions (user_id, material_id, physical_copy_id, borrowing_policy_version_id, processed_by_user_id, borrowed_at, due_at, initial_due_at, transaction_status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Borrowed', NOW())`, [borrower.user_id, copy.material_id, copy.physical_copy_id, policy.versionId, processedByUserId, borrowedAt, dueAt, dueAt],
          )
          transactionId = Number(insert.insertId)
        }
        if(deskEligibility)await connection.execute('UPDATE borrow_transactions SET borrowing_policy_version_id=?,initial_due_at=(?::timestamptz AT TIME ZONE \'Asia/Manila\'),borrowed_at=(?::timestamptz AT TIME ZONE \'Asia/Manila\'),due_at=(?::timestamptz AT TIME ZONE \'Asia/Manila\') WHERE transaction_id=?',[deskEligibility.policy.borrowing_policy_version_id,dueAt,borrowedAt,dueAt,transactionId])
        const fulfilledReservation = queueHead && Number(queueHead.user_id) === Number(borrower.user_id)
          && queueHead.reservation_status === 'ready_for_pickup' ? queueHead : null
        if (fulfilledReservation) {
          await connection.execute('UPDATE borrow_transactions SET reservation_id=? WHERE transaction_id=?', [fulfilledReservation.reservation_id, transactionId])
          await connection.execute(`UPDATE reservations SET reservation_status = 'claimed', accession_id = ?, assigned_physical_copy_id = ?, ${''} updated_at = NOW() WHERE reservation_id = ?`, [copy.material_id, copy.physical_copy_id, queueHead.reservation_id])
          await notifyReservationStatus(connection, Number(queueHead.reservation_id), Number(borrower.user_id), String(copy.title), 'claimed',null,borrowedAt)
          if(queueHead.request_kind!=='CartHandover') await compactQueue(connection, Number(copy.title_id), Number(queueHead.queue_position))
        }
        await connection.execute("UPDATE physical_copies SET availability_status = 'Borrowed', row_version = row_version + 1, updated_at = NOW() WHERE physical_copy_id = ?", [copy.physical_copy_id])
        await connection.execute("UPDATE materials SET availability_status = 'Borrowed', updated_at = NOW() WHERE material_id = ?", [copy.material_id])
        await insertUserNotice(connection, { userId: Number(borrower.user_id), title: 'Borrow confirmed', body: `${copy.title} is due ${manilaTime(dueAt)}.`, triggerType: 'Due Date', sourceType: 'Borrow Transaction', sourceId: transactionId, actionPath: rolePath(borrower.role_name, 'my-books'), priority: 'Normal', dedupeKey: `loan:${transactionId}:borrowed` })
        await connection.execute(`INSERT INTO admin_notifications (event_type, actor_user_id, reservation_id, borrow_transaction_id, book_title_id, message_title, message_body) VALUES ('checkout_confirmed', ?, ?, ?, ?, 'Checkout confirmed', ?)`, [borrower.user_id, fulfilledReservation?.reservation_id ?? null, transactionId, copy.title_id, `${borrower.full_name} borrowed ${copy.title}.`])
        if (confirmation.overrideReason && confirmation.decisionId && confirmation.warningCodes.length > 0 && processedByUserId) {
          await connection.execute(
            `INSERT INTO circulation_override_events
              (borrow_transaction_id, borrower_user_id, physical_copy_id, approved_by_user_id, warning_codes, override_reason, preflight_decision_id, approved_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              transactionId,
              Number(borrower.user_id),
              Number(copy.physical_copy_id),
              processedByUserId,
              JSON.stringify(confirmation.warningCodes),
              confirmation.overrideReason,
              confirmation.decisionId,
              borrowedAt,
            ],
          )
        }
        await notifyStaffRolesSafe(connection, {
          key: `loan:${transactionId}:borrowed`,
          title: 'Book checked out',
          body: `${copy.title} (${copy.accession_number}) checked out. Due ${manilaTime(dueAt)}.`,
          type: 'Due Date',
          sourceType: 'Borrow Transaction',
          sourceId: transactionId,
          personUserId: Number(borrower.user_id),
          librarianPath: '/librarian/circulation',
          staffPath: '/staff/circulation',
          priority: 'Normal',
        })
        await connection.commit()
        return { transactionId, requestGroupId: pendingClaim?.request_group_id ?? null, borrower: { userId: Number(borrower.user_id), name: borrower.full_name, schoolId: borrower.school_id, role: borrower.role_name }, copy: { physicalCopyId: Number(copy.physical_copy_id), title: copy.title, accessionNumber: copy.accession_number, barcode: copy.barcode }, status: 'Borrowed', borrowedAt, dueAt, dueCutoff: dueAt.toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }), policyVersionId: policy.versionId }
      } catch (error) { await connection.rollback(); throw error } finally { connection.release() }
    },

    async fulfillClaim(actorValue: unknown, body: unknown) {
      const actor = actorValue && typeof actorValue === 'object' ? actorValue as { accountId?: unknown; role?: unknown } : {}
      if (!['Librarian', 'Staff'].includes(String(actor.role ?? ''))) {
        throw new HttpError(403, 'CIRCULATION_FORBIDDEN', 'Only an administrator or librarian may fulfill a counter claim.')
      }
      const actorAccountId = positiveCirculationId(actor.accountId, 'actorAccountId')
      return createCirculationService(database, clock).confirmCheckout(actorAccountId, body, true)
    },

    async preflightRenewal(actor: RenewalActor, transactionIdValue: unknown) {
      return renewalService.preflight(transactionIdValue, actor)
    },

    async submitRenewal(actor: RenewalActor, transactionIdValue: unknown, body: unknown) {
      return renewalService.submit(transactionIdValue, actor, body)
    },

    async staffRenewal(actor: RenewalActor, transactionIdValue: unknown, body: unknown) {
      return renewalService.submit(transactionIdValue, actor, body)
    },

    async returnBook(actorAccountIdValue: unknown, transactionIdValue: unknown, options: { condition?: string | null; reviewedFineToken?: string | null } = {}) {
      const actorAccountId = positiveCirculationId(actorAccountIdValue, 'actorAccountId'); const transactionId = positiveCirculationId(transactionIdValue, 'transactionId')
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction();
        await connection.execute('SELECT settings_id FROM library_profile_settings WHERE settings_id=1 FOR UPDATE')
        const returningStaffUserId = await actorUserId(connection, actorAccountId)
        const [rows] = await connection.execute<RowDataPacket[]>(
          `SELECT bt.transaction_id, bt.user_id, bt.material_id, bt.physical_copy_id, ${loanTimestamp('bt.due_at')}, bt.transaction_status, bt.lost_confirmed_at,
                  pc.title_id, pc.accession_number, pc.condition_status, pc.lifecycle_status, COALESCE(t.title, (SELECT m.title FROM materials m WHERE m.material_id = bt.material_id)) AS title, (SELECT user_role FROM users WHERE user_id = bt.user_id) AS user_role FROM borrow_transactions bt
             LEFT JOIN physical_copies pc ON pc.physical_copy_id = bt.physical_copy_id OR (bt.physical_copy_id IS NULL AND pc.material_id = bt.material_id) LEFT JOIN titles t ON t.title_id = pc.title_id
            WHERE bt.transaction_id = ? LIMIT 1 FOR UPDATE OF bt`, [transactionId],
        )
        const loan = rows[0]
        if (!loan) throw new HttpError(404, 'CIRCULATION_TRANSACTION_NOT_FOUND', 'The borrowing transaction was not found.')
        if (loan.lost_confirmed_at) throw new HttpError(422, 'CIRCULATION_RETURN_LOST_CONFIRMED', 'This loan was already confirmed lost. Resolve it through Clearance or Inventory.')
        if (!['Borrowed', 'Overdue'].includes(String(loan.transaction_status))) throw new HttpError(422, 'CIRCULATION_RETURN_INVALID', 'Only active or overdue transactions can be returned.')
        const returnedAt = clock()
        const calculation = await evaluateLoanFine(connection, loan.due_at, loan.user_role, returnedAt, 'finalized')
        let fineBreakdown: OverdueFineBreakdown | null = calculation?.breakdown ?? null
        if (options.reviewedFineToken !== undefined && (options.reviewedFineToken || fineBreakdown?.finalAmount)
          && options.reviewedFineToken !== loanFineReviewToken(transactionId, fineBreakdown)) {
          throw new HttpError(409, 'DESK_RETURN_FINE_CHANGED', 'Review the current overdue fine before confirming this return.')
        }
        let lateFine = 0
        let fineId: number | null = null
        let fineAmount = fineBreakdown?.finalAmount ?? null
        if (calculation && calculation.charge.amount > 0) {
            const { charge, breakdown } = calculation
            const [finalized] = await connection.execute<ResultSetHeader>(
              `INSERT INTO fines(transaction_id,user_id,fine_type,fine_amount,payment_status,calculation_basis,overdue_units,rate_applied,maximum_cap_applied,applied_date,finalized_at,notes,updated_at)
               VALUES (?,?,'Overdue',?,'Unpaid',?,?,?,?,NOW(),(?::timestamptz AT TIME ZONE 'Asia/Manila'),'Finalized when the book was returned',NOW())
               ON CONFLICT (transaction_id) DO UPDATE SET fine_amount=EXCLUDED.fine_amount,payment_status='Unpaid',calculation_basis=EXCLUDED.calculation_basis,overdue_units=EXCLUDED.overdue_units,rate_applied=EXCLUDED.rate_applied,maximum_cap_applied=EXCLUDED.maximum_cap_applied,finalized_at=EXCLUDED.finalized_at,notes=EXCLUDED.notes,updated_at=NOW()
               WHERE fines.fine_type='Overdue' AND fines.finalized_at IS NULL AND fines.payment_status IN ('Accruing','Unpaid')`,
              [transactionId,loan.user_id,charge.amount,charge.basis,charge.units,charge.rate,charge.capApplied?breakdown.maximumFine:null,returnedAt],
            )
            const [saved] = await connection.execute<RowDataPacket[]>('SELECT fine_id,fine_amount,payment_status FROM fines WHERE transaction_id=? LIMIT 1', [transactionId])
            if (saved[0]) {
              fineId = saved[0].fine_id == null ? null : Number(saved[0].fine_id)
              fineAmount = Number(saved[0].fine_amount)
              if (!['Paid', 'Waived', 'Voided'].includes(String(saved[0].payment_status))) lateFine = fineAmount
            }
            if (finalized.affectedRows === 0) fineBreakdown = null
        } else if (calculation) {
          await connection.execute(`UPDATE fines SET fine_amount=0,payment_status='Waived',finalized_at=(?::timestamptz AT TIME ZONE 'Asia/Manila'),notes='No overdue fine was due at return',updated_at=NOW()
            WHERE transaction_id=? AND fine_type='Overdue' AND payment_status='Accruing' AND finalized_at IS NULL`, [returnedAt, transactionId])
        }
        await connection.execute(`UPDATE borrow_transactions SET transaction_status='Returned',returned_at=(?::timestamptz AT TIME ZONE 'Asia/Manila'),return_fine_breakdown=?::jsonb,updated_at=NOW() WHERE transaction_id=?`, [returnedAt, fineBreakdown ? JSON.stringify(fineBreakdown) : null, transactionId])
        await resolveLongOverdueCaseAtReturn(connection, transactionId, returningStaffUserId, returnedAt)
        await insertUserNotice(connection, { userId: Number(loan.user_id), title: 'Book returned', body: returnedNoticeBody(String(loan.title), returnedAt, lateFine, options.condition), triggerType: 'Return', sourceType: 'Borrow Transaction', sourceId: transactionId, actionPath: rolePath(loan.user_role, 'borrowing'), priority: 'Normal', dedupeKey: `loan:${transactionId}:returned` })
        {const release=await prepareReturnedCopy(connection,loan as any,returnedAt);await connection.execute("INSERT INTO admin_notifications(event_type,actor_user_id,borrow_transaction_id,book_title_id,message_title,message_body) VALUES ('return_completed',?,?,?,'Return completed',?)",[loan.user_id,transactionId,loan.title_id,`${loan.title} was returned${release.nextReservationId?' and assigned for preparation':''}.`]);await notifyStaffRolesSafe(connection,{key:`loan:${transactionId}:returned`,title:'Book returned',body:`${loan.title} (${loan.accession_number}) was returned${lateFine>0?` with PHP ${lateFine.toFixed(2)} late fine`:''}.`,type:'Return',sourceType:'Borrow Transaction',sourceId:transactionId,personUserId:Number(loan.user_id),librarianPath:'/librarian/circulation',staffPath:'/staff/circulation',priority:lateFine>0?'Important':'Normal'});await connection.commit();return {transactionId,status:'Returned',returnedAt,fineId,fineAmount,fineBreakdown,...release}}
      } catch (error) { await connection.rollback(); throw error } finally { connection.release() }
    },

    async calculatePenalty(transactionIdValue: unknown) {
      const transactionId = positiveCirculationId(transactionIdValue, 'transactionId'); const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const [rows] = await connection.execute<RowDataPacket[]>(`SELECT transaction_id, user_id, transaction_status, lost_confirmed_at, ${loanTimestamp('due_at')}, ${loanTimestamp('returned_at')},
          to_jsonb(borrow_transactions)->'return_fine_breakdown' AS return_fine_breakdown, (SELECT user_role FROM users WHERE user_id=borrow_transactions.user_id) AS user_role
          FROM borrow_transactions WHERE transaction_id = ? LIMIT 1 FOR UPDATE`, [transactionId])
        const loan = rows[0]
        if (!loan) throw new HttpError(404, 'CIRCULATION_TRANSACTION_NOT_FOUND', 'The borrowing transaction was not found.')
        if (!loan.due_at || loan.lost_confirmed_at || (loan.transaction_status && !['Borrowed', 'Overdue', 'Returned'].includes(String(loan.transaction_status)))) {
          throw new HttpError(422, 'CIRCULATION_PENALTY_INVALID', 'Penalty can only be calculated for active, overdue, or returned loans with a due date.')
        }
        if (loan.returned_at || loan.transaction_status === 'Returned') {
          const [fines] = await connection.execute<RowDataPacket[]>(`SELECT fine_amount,calculation_basis,overdue_units,rate_applied,maximum_cap_applied FROM fines WHERE transaction_id=? AND fine_type='Overdue' LIMIT 1`, [transactionId])
          const saved = fines[0]
          const fineBreakdown: OverdueFineBreakdown | null = loan.return_fine_breakdown ?? null
          await connection.commit()
          return { transactionId, amount:Number(saved?.fine_amount??fineBreakdown?.finalAmount??0), currency:'PHP', basis:saved?.calculation_basis??'Hourly', units:Number(saved?.overdue_units??0), rate:Number(saved?.rate_applied??fineBreakdown?.hourlyRate??0), maximumPenalty:fineBreakdown?.maximumFine??null, capApplied:saved?.maximum_cap_applied!=null, fineBreakdown }
        }
        const calculation = await evaluateLoanFine(connection,loan.due_at,loan.user_role,clock(),'estimated')
        if (!calculation) throw new HttpError(422,'CIRCULATION_PENALTY_INVALID','This loan has no valid due date.')
        const { breakdown, charge } = calculation
        if (charge.amount > 0) {
          await connection.execute(
            `INSERT INTO fines (transaction_id,user_id,fine_type,fine_amount,payment_status,calculation_basis,overdue_units,rate_applied,maximum_cap_applied,applied_date,notes,updated_at)
             VALUES (?,?,'Overdue',?,'Accruing',?,?,?,?,NOW(),'Calculated from library hours and overdue days',NOW())
             ON CONFLICT (transaction_id) DO UPDATE SET fine_amount=EXCLUDED.fine_amount,payment_status='Accruing',calculation_basis=EXCLUDED.calculation_basis,overdue_units=EXCLUDED.overdue_units,rate_applied=EXCLUDED.rate_applied,maximum_cap_applied=EXCLUDED.maximum_cap_applied,notes=EXCLUDED.notes,updated_at=NOW()
             WHERE fines.fine_type='Overdue' AND fines.finalized_at IS NULL AND fines.payment_status IN ('Accruing','Unpaid')`,
            [transactionId,loan.user_id,charge.amount,charge.basis,charge.units,charge.rate,charge.capApplied?breakdown.maximumFine:null],
          )
        }
        await connection.commit(); return { transactionId, amount:charge.amount, currency: 'PHP', basis:charge.basis, units:charge.units, rate:charge.rate,maximumPenalty:breakdown.maximumFine,capApplied:charge.capApplied,fineBreakdown:breakdown }
      } catch (error) { await connection.rollback(); throw error } finally { connection.release() }
    },

    async adminNotifications(limitValue: unknown = 20) {
      const limit = Math.min(Number.isFinite(Number(limitValue)) ? Math.max(Math.trunc(Number(limitValue)), 1) : 20, 100)
      const [rows] = await database.execute<RowDataPacket[]>(`SELECT admin_notification_id, event_type, message_title, message_body, created_at FROM admin_notifications ORDER BY created_at DESC, admin_notification_id DESC LIMIT ${limit}`)
      return rows.map((row) => ({ id: Number(row.admin_notification_id), eventType: row.event_type, title: row.message_title, message: row.message_body, createdAt: row.created_at }))
    },
  }
}

export const circulationService = createCirculationService()
export const circulationQueue = { compactQueue }
