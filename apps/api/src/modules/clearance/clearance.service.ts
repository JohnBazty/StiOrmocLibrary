import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from '../../config/db.js'
import { db } from '../../config/db.js'
import { excluded, forUpdate, timestampDiffSeconds } from '../../config/sql-dialect.js'
import { HttpError } from '../../core/http-error.ts'
import { createFinesService } from '../fines/fines.service.ts'
import { localPaymentPreview } from '../payments/payments.preview.ts'
import { previewCredit, type PreviewCredit } from '../payments/preview-balances.ts'
import { insertUserNotice, rolePath } from '../notifications/user-notices.ts'
import { notifyStaffRolesSafe } from '../notifications/transaction-notifications.ts'
import { positiveId, validateLostDecision, validateOverride, validateRevocation } from './clearance.validation.ts'
import { readLostBookSettings } from './lost-book-settings.service.ts'
import { allocateWaitingRequests } from '../reservations/book-request.service.ts'

export type ClearanceActor = { accountId?: number; role?: string }
/** Confirmed lost-book charge resolutions that are owed: a supplier quotation, or the book price (damage cases). */
const CHARGED_RESOLUTIONS = ['Quoted', 'Book Price']
/** A lost book the borrower chose to replace still blocks clearance until the copy arrives. */
const awaitingNote = (count: number) => `${count} lost ${count === 1 ? 'book' : 'books'} waiting for a replacement copy`

function actorAccountId(actor: ClearanceActor) {
  return positiveId(actor.accountId, 'Account ID')
}

async function linkedUserId(executor: Pool | PoolConnection, accountId: number) {
  const [rows] = await executor.execute<RowDataPacket[]>('SELECT user_id FROM accounts WHERE account_id = ? AND user_id IS NOT NULL LIMIT 1', [accountId])
  const userId = rows[0]?.user_id ? Number(rows[0].user_id) : null
  if (!userId) throw new HttpError(422, 'CLEARANCE_PROFILE_NOT_LINKED', 'This login account is not linked to a library profile.')
  return userId
}

function requireStaff(actor: ClearanceActor) {
  if (!['Admin', 'Librarian'].includes(String(actor.role))) throw new HttpError(403, 'CLEARANCE_STAFF_ONLY', 'Only authorized staff can manage clearance records.')
}
function requireLibrarian(actor: ClearanceActor) {
  if (actor.role !== 'Librarian') throw new HttpError(403, 'CLEARANCE_LIBRARIAN_ONLY', 'Only Librarian accounts can manage lost-book charges.')
}

/** The body is built only from the status: never the typed override reason or any name. */
async function notifyClearanceChange(connection: PoolConnection, userId: number, overrideId: number, event: 'granted' | 'revoked', status: string) {
  const [rows] = await connection.execute<RowDataPacket[]>('SELECT user_role FROM users WHERE user_id=? LIMIT 1', [userId])
  await insertUserNotice(connection, {
    userId, title: 'Clearance updated',
    body: `Your clearance status is now ${status}.${event === 'revoked' ? ' Contact the library for details.' : ''}`,
    triggerType: 'Clearance', sourceType: 'Clearance Override', sourceId: overrideId,
    actionPath: rolePath(rows[0]?.user_role, 'clearance'), priority: 'Important', dedupeKey: `clearance-override:${overrideId}:${event}`,
  })
  await notifyStaffRolesSafe(connection, {
    key: `clearance-override:${overrideId}:${event}`,
    title: 'Clearance override updated',
    body: `Clearance status changed to ${status} (override ${event}).`,
    type: 'Clearance',
    sourceType: 'Clearance Override',
    sourceId: overrideId,
    personUserId: userId,
    librarianPath: '/librarian/clearance',
    staffPath: '/staff/notifications',
    adminPath: '/admin/clearance',
    priority: 'Important',
  })
}

export function createClearanceService(database: Pool = db, options: { previewCredits?: (actor: ClearanceActor) => Promise<PreviewCredit[]>; staffPreviewCredits?: (actor: ClearanceActor) => Promise<PreviewCredit[]> } = {}) {
  async function staffCredits(actor: ClearanceActor) {
    requireStaff(actor)
    return options.staffPreviewCredits ? options.staffPreviewCredits(actor) : database === db && localPaymentPreview ? localPaymentPreview.staffCredits(actor) : []
  }
  async function staffCompute(actor: ClearanceActor, userId: number, executor: Pool | PoolConnection = database) {
    const credits=(await staffCredits(actor)).filter(row=>row.userId===userId)
    return compute(userId, !options.staffPreviewCredits && !(database === db && localPaymentPreview), credits, executor)
  }
  async function projectedStudents(actor: ClearanceActor) {
    const [students,credits]=await Promise.all([aggregateStudents(),staffCredits(actor)])
    const result=[]
    for(const student of students) {
      const scoped=credits.filter(row=>row.userId===student.student.userId)
      result.push(scoped.length ? await compute(student.student.userId,false,scoped) : student)
    }
    return result
  }
  async function aggregateStudents() {
    const [rows] = await database.execute<RowDataPacket[]>(
      `SELECT u.user_id,u.school_id,u.full_name,u.course_or_strand,u.section,u.account_status,
              COALESCE(loans.active_loans,0) ${'+ (SELECT COUNT(*) FROM in_library_uses iu WHERE iu.user_id=u.user_id AND iu.ended_at IS NULL)'} AS active_loans,
              COALESCE(fines.unpaid_fines,0) AS unpaid_fines,
              COALESCE(losses.unpaid_replacement,0) AS unpaid_replacement,
              COALESCE(losses.awaiting_replacement,0) AS awaiting_replacement,
              active_override.clearance_override_id,active_override.override_status,active_override.reason AS override_reason
         FROM users u
         LEFT JOIN (
           SELECT user_id,COUNT(*) AS active_loans FROM borrow_transactions
            WHERE transaction_status IN ('Borrowed','Overdue') AND lost_confirmed_at IS NULL GROUP BY user_id
         ) loans ON loans.user_id=u.user_id
         LEFT JOIN (
           SELECT f.user_id,SUM(GREATEST(f.fine_amount-COALESCE(payments.paid,0)-COALESCE(adjustments.adjusted,0),0)) AS unpaid_fines
             FROM fines f
             LEFT JOIN (
               SELECT a.fine_id,SUM(a.amount_allocated) AS paid FROM fine_payment_allocations a
               INNER JOIN fine_payment_receipts r ON r.fine_payment_receipt_id=a.fine_payment_receipt_id AND r.receipt_status='Issued'
               WHERE a.fine_id IS NOT NULL GROUP BY a.fine_id
             ) payments ON payments.fine_id=f.fine_id
             LEFT JOIN (SELECT fine_id,SUM(amount_adjusted) AS adjusted FROM fine_adjustments GROUP BY fine_id) adjustments ON adjustments.fine_id=f.fine_id
            WHERE f.payment_status IN ('Accruing','Unpaid','Partially Paid') GROUP BY f.user_id
         ) fines ON fines.user_id=u.user_id
         LEFT JOIN (
           SELECT user_id,COALESCE(SUM(replacement_charge) FILTER (WHERE charge_resolution IN ('Quoted','Book Price') AND payment_status='Unpaid'),0) AS unpaid_replacement,
                  COUNT(*) FILTER (WHERE charge_resolution='Awaiting Replacement') AS awaiting_replacement
             FROM lost_book_reports
            WHERE report_status='Confirmed' GROUP BY user_id
         ) losses ON losses.user_id=u.user_id
         LEFT JOIN clearance_overrides active_override
           ON active_override.clearance_override_id=(
             SELECT recent.clearance_override_id FROM clearance_overrides recent
              WHERE recent.user_id=u.user_id AND recent.revoked_at IS NULL
                AND (recent.expires_at IS NULL OR recent.expires_at>NOW())
              ORDER BY recent.applied_at DESC,recent.clearance_override_id DESC LIMIT 1
           )
        WHERE u.user_role='Student' ORDER BY u.full_name,u.user_id`,
    )
    return rows.map((row) => {
      const activeLoans = Number(row.active_loans ?? 0)
      const unpaidFines = Number(row.unpaid_fines ?? 0)
      const unpaidReplacement = Number(row.unpaid_replacement ?? 0)
      const awaitingReplacement = Number(row.awaiting_replacement ?? 0)
      const computedStatus = activeLoans || unpaidFines > 0 || unpaidReplacement > 0 || awaitingReplacement > 0 ? 'Not Cleared' : 'Cleared'
      const status = row.override_status ? String(row.override_status) : computedStatus
      const reasons = [activeLoans ? `${activeLoans} unreturned ${activeLoans === 1 ? 'book' : 'books'}` : '', unpaidFines ? `PHP ${unpaidFines.toFixed(2)} unpaid overdue fines` : '', unpaidReplacement ? `PHP ${unpaidReplacement.toFixed(2)} unpaid lost-book replacement charges` : '', awaitingReplacement ? awaitingNote(awaitingReplacement) : ''].filter(Boolean)
      return {
        student: { userId: Number(row.user_id), schoolId: String(row.school_id), name: String(row.full_name), program: row.course_or_strand ?? null, section: row.section ?? null, accountStatus: String(row.account_status) },
        status, computedStatus, reason: row.override_status ? `Authorized override: ${row.override_reason}` : reasons.join('; ') || 'No library obligations', checkedAt: new Date(),
        summary: { activeLoans, unpaidOverdueFines: unpaidFines, unpaidReplacementCharges: unpaidReplacement, totalOutstanding: unpaidFines + unpaidReplacement, blockCount: activeLoans + (unpaidFines > 0 ? 1 : 0) + (unpaidReplacement > 0 ? 1 : 0) },
        loans: [], fines: [], lostBooks: [], activeOverride: row.clearance_override_id ? { overrideId: Number(row.clearance_override_id), status: String(row.override_status), reason: String(row.override_reason) } : null, overrideHistory: [],
      }
    })
  }

  async function compute(userId: number, updateCache = true, credits: PreviewCredit[] = [], executor: Pool | PoolConnection = database) {
    const reads = [
      () => executor.execute<RowDataPacket[]>(
        `SELECT u.user_id, u.school_id, u.full_name, u.course_or_strand, u.section, u.account_status
           FROM users u WHERE u.user_id = ? AND u.user_role IN ('Student','Faculty') LIMIT 1`, [userId],
      ),
      () => executor.execute<RowDataPacket[]>(
        `SELECT bt.transaction_id, bt.transaction_status, bt.borrowed_at, bt.due_at, f.fine_id,
                COALESCE(t.title,m.title) AS title, COALESCE(pc.accession_number,m.barcode) AS accession_number,
                CASE WHEN bt.due_at IS NULL OR bt.due_at >= (NOW() AT TIME ZONE 'Asia/Manila') THEN 0
                     ELSE CEIL(${timestampDiffSeconds('bt.due_at', "(NOW() AT TIME ZONE 'Asia/Manila')")}/3600) END AS overdue_hours,
                GREATEST(COALESCE(f.fine_amount,0)-COALESCE(fp.paid,0)-COALESCE(fa.adjusted,0),0) AS current_fine
           FROM borrow_transactions bt INNER JOIN materials m ON m.material_id=bt.material_id
           LEFT JOIN physical_copies pc ON pc.physical_copy_id=bt.physical_copy_id
           LEFT JOIN titles t ON t.title_id=pc.title_id
           LEFT JOIN fines f ON f.transaction_id=bt.transaction_id AND f.payment_status IN ('Accruing','Unpaid','Partially Paid')
           LEFT JOIN (SELECT a.fine_id,SUM(a.amount_allocated) AS paid FROM fine_payment_allocations a INNER JOIN fine_payment_receipts r ON r.fine_payment_receipt_id=a.fine_payment_receipt_id AND r.receipt_status='Issued' WHERE a.fine_id IS NOT NULL GROUP BY a.fine_id) fp ON fp.fine_id=f.fine_id
           LEFT JOIN (SELECT fine_id,SUM(amount_adjusted) AS adjusted FROM fine_adjustments GROUP BY fine_id) fa ON fa.fine_id=f.fine_id
          WHERE bt.user_id=? AND bt.transaction_status IN ('Borrowed','Overdue') AND bt.lost_confirmed_at IS NULL
          ORDER BY bt.due_at, bt.transaction_id`, [userId],
      ),
      () => executor.execute<RowDataPacket[]>(
        `SELECT calculated.* FROM (
           SELECT f.fine_id,f.transaction_id,f.calculation_basis,f.overdue_units,f.rate_applied,f.applied_date,f.notes,
                  to_jsonb(bt)->'return_fine_breakdown' AS return_fine_breakdown,
                  COALESCE(t.title,m.title,fi.category,'Library fine') AS title,
                  GREATEST(f.fine_amount-COALESCE(fp.paid,0)-COALESCE(fa.adjusted,0),0) AS fine_amount
             FROM fines f
             LEFT JOIN borrow_transactions bt ON bt.transaction_id=f.transaction_id
             LEFT JOIN materials m ON m.material_id=bt.material_id
             LEFT JOIN physical_copies pc ON pc.physical_copy_id=bt.physical_copy_id
             LEFT JOIN titles t ON t.title_id=pc.title_id
             LEFT JOIN fine_infractions fi ON fi.fine_id=f.fine_id
             LEFT JOIN (SELECT a.fine_id,SUM(a.amount_allocated) AS paid FROM fine_payment_allocations a INNER JOIN fine_payment_receipts r ON r.fine_payment_receipt_id=a.fine_payment_receipt_id AND r.receipt_status='Issued' WHERE a.fine_id IS NOT NULL GROUP BY a.fine_id) fp ON fp.fine_id=f.fine_id
             LEFT JOIN (SELECT fine_id,SUM(amount_adjusted) AS adjusted FROM fine_adjustments GROUP BY fine_id) fa ON fa.fine_id=f.fine_id
            WHERE f.user_id=? AND f.payment_status IN ('Accruing','Unpaid','Partially Paid')
         ) calculated WHERE calculated.fine_amount>0 ORDER BY calculated.applied_date DESC`, [userId],
      ),
      () => executor.execute<RowDataPacket[]>(
        `SELECT l.lost_book_report_id, l.transaction_id, l.report_status, l.purchase_price_snapshot,
                l.replacement_charge, l.charge_resolution, l.resolution_reason, l.payment_status, l.reported_at, l.verified_at,
                (SELECT COALESCE(SUM(a.amount_allocated),0) FROM fine_payment_allocations a
                 JOIN fine_payment_receipts r ON r.fine_payment_receipt_id=a.fine_payment_receipt_id AND r.receipt_status='Issued'
                 WHERE a.lost_book_report_id=l.lost_book_report_id) AS paid_amount,
                t.title_id, COALESCE(pc.cost_php, t.purchase_price) AS title_price, q.quotation_id AS current_quotation_id, q.quoted_amount AS current_quotation_amount,
                COALESCE(t.title,m.title) AS title
           FROM lost_book_reports l INNER JOIN borrow_transactions bt ON bt.transaction_id=l.transaction_id
           INNER JOIN materials m ON m.material_id=bt.material_id
           LEFT JOIN physical_copies pc ON pc.physical_copy_id=bt.physical_copy_id
           LEFT JOIN titles t ON t.title_id=pc.title_id
           LEFT JOIN book_quotations q ON q.quotation_id=(SELECT MAX(q2.quotation_id) FROM book_quotations q2 WHERE q2.title_id=t.title_id)
          WHERE l.user_id=? ORDER BY l.reported_at DESC`, [userId],
      ),
      () => executor.execute<RowDataPacket[]>(
        `SELECT o.clearance_override_id, o.override_status, o.reason, o.applied_at, o.expires_at,
                u.full_name AS applied_by
           FROM clearance_overrides o INNER JOIN users u ON u.user_id=o.applied_by_user_id
          WHERE o.user_id=? AND o.revoked_at IS NULL AND (o.expires_at IS NULL OR o.expires_at>NOW())
          ORDER BY o.applied_at DESC, o.clearance_override_id DESC LIMIT 1`, [userId],
      ),
      () => executor.execute<RowDataPacket[]>(
        `SELECT o.clearance_override_id, o.override_status, o.reason, o.applied_at, o.expires_at,
                o.revoked_at, o.revocation_reason, applied.full_name AS applied_by,
                revoked.full_name AS revoked_by
           FROM clearance_overrides o INNER JOIN users applied ON applied.user_id=o.applied_by_user_id
           LEFT JOIN users revoked ON revoked.user_id=o.revoked_by_user_id
          WHERE o.user_id=? ORDER BY o.applied_at DESC, o.clearance_override_id DESC`, [userId],
      ),
    ]
    // The pool reads in parallel; one transaction connection must not run concurrent queries (pg 8.23 deprecates it).
    const results = executor === database ? await Promise.all(reads.map((read) => read())) : []
    if (executor !== database) for (const read of reads) results.push(await read())
    const [[userRows], [loanRows], [fineRows], [lostRows], [overrideRows], [historyRows]] = results
    const user = userRows[0]
    if (!user) throw new HttpError(404, 'CLEARANCE_STUDENT_NOT_FOUND', 'The student profile was not found.')
    {
      const [uses]=await executor.execute<RowDataPacket[]>(`SELECT -iu.use_id AS transaction_id,t.title,COALESCE(pc.accession_number,ri.accession_number) AS accession_number,CASE WHEN iu.status='Review' THEN 'In-library: hand-back missing' ELSE 'In-library use' END AS transaction_status,iu.started_at AS borrowed_at,iu.hand_back_by AS due_at,0 AS overdue_hours,0 AS current_fine FROM in_library_uses iu LEFT JOIN physical_copies pc ON pc.physical_copy_id=iu.physical_copy_id LEFT JOIN research_inventory ri ON ri.research_inventory_id=iu.research_inventory_id JOIN titles t ON t.title_id=COALESCE(pc.title_id,ri.title_id) WHERE iu.user_id=? AND iu.ended_at IS NULL ORDER BY iu.started_at`,[userId])
      loanRows.push(...uses)
    }
    // Borrower and staff presentation share verified private credits. The official
    // clearance cache never receives a standing projected from these credits.
    for (const row of fineRows) {
      const balance = Math.round(Number(row.fine_amount ?? 0) * 100)
      row.fine_amount = (balance - previewCredit(credits, 'Fine', Number(row.fine_id), balance).applied) / 100
    }
    fineRows.splice(0, fineRows.length, ...fineRows.filter(row => Number(row.fine_amount) > 0))
    for (const row of lostRows) {
      if (row.report_status !== 'Confirmed' || !CHARGED_RESOLUTIONS.includes(String(row.charge_resolution)) || row.payment_status !== 'Unpaid') continue
      const balance = Math.max(0, Math.round(Number(row.replacement_charge ?? 0) * 100) - Math.round(Number(row.paid_amount ?? 0) * 100))
      const applied = previewCredit(credits, 'LostBook', Number(row.lost_book_report_id), balance).applied
      row.replacement_charge = (balance - applied) / 100
      if (balance === applied) row.payment_status = 'Paid'
    }
    for (const row of loanRows) {
      if (!row.fine_id) continue
      const balance = Math.round(Number(row.current_fine ?? 0) * 100)
      row.current_fine = (balance - previewCredit(credits, 'Fine', Number(row.fine_id), balance).applied) / 100
    }
    const unpaidFines = fineRows.reduce((sum, row) => sum + Number(row.fine_amount ?? 0), 0)
    const unpaidReplacement = lostRows
      .filter((row) => row.report_status === 'Confirmed' && CHARGED_RESOLUTIONS.includes(String(row.charge_resolution)) && row.payment_status === 'Unpaid')
      .reduce((sum, row) => sum + Number(row.replacement_charge ?? 0), 0)
    const activeLoans = loanRows.length
    const awaitingReplacement = lostRows.filter((row) => row.report_status === 'Confirmed' && row.charge_resolution === 'Awaiting Replacement').length
    const computedStatus = activeLoans || unpaidFines > 0 || unpaidReplacement > 0 || awaitingReplacement > 0 ? 'Not Cleared' : 'Cleared'
    const activeOverride = overrideRows[0]
    const status = activeOverride?.override_status ? String(activeOverride.override_status) : computedStatus
    const reasons = [
      activeLoans ? `${activeLoans} unreturned ${activeLoans === 1 ? 'book' : 'books'}` : '',
      unpaidFines > 0 ? `PHP ${unpaidFines.toFixed(2)} unpaid overdue fines` : '',
      unpaidReplacement > 0 ? `PHP ${unpaidReplacement.toFixed(2)} unpaid lost-book replacement charges` : '',
      awaitingReplacement > 0 ? awaitingNote(awaitingReplacement) : '',
    ].filter(Boolean)
    const reason = activeOverride ? `Authorized override: ${activeOverride.reason}` : reasons.join('; ') || 'No library obligations'
    const lostSettings = lostRows.some((row) => row.report_status === 'Confirmed' && row.charge_resolution === 'Awaiting Replacement')
      ? await readLostBookSettings(executor)
      : null
    if (updateCache) await executor.execute(
      `INSERT INTO clearance_statuses(user_id,standing_status,reason_block_details,reviewed_by_user_id,last_checked_at,updated_at)
       VALUES (?,?,?,NULL,NOW(),NOW())
       ON CONFLICT (user_id) DO UPDATE SET standing_status=${excluded('standing_status')},reason_block_details=${excluded('reason_block_details')},
         last_checked_at=NOW(),updated_at=NOW()`, [userId, status, reason],
    )
    return {
      student: { userId: Number(user.user_id), schoolId: String(user.school_id), name: String(user.full_name), program: user.course_or_strand ?? null, section: user.section ?? null, accountStatus: String(user.account_status) },
      status, computedStatus, reason, checkedAt: new Date(),
      summary: { activeLoans, unpaidOverdueFines: unpaidFines, unpaidReplacementCharges: unpaidReplacement, totalOutstanding: unpaidFines + unpaidReplacement, blockCount: activeLoans + fineRows.length + lostRows.filter((row) => row.report_status === 'Confirmed' && CHARGED_RESOLUTIONS.includes(String(row.charge_resolution)) && row.payment_status === 'Unpaid').length },
      loans: loanRows.map((row) => ({ transactionId: Number(row.transaction_id), title: String(row.title), accessionNumber: row.accession_number, status: String(row.transaction_status), borrowedAt: row.borrowed_at, dueAt: row.due_at, overdueHours: Number(row.overdue_hours ?? 0), currentFine: Number(row.current_fine ?? 0) })),
      fines: fineRows.map((row) => ({ fineId: Number(row.fine_id), transactionId: row.transaction_id ? Number(row.transaction_id) : null, title: String(row.title), amount: Number(row.fine_amount), basis: String(row.calculation_basis), overdueUnits: Number(row.overdue_units), rate: Number(row.rate_applied), appliedAt: row.applied_date, notes: row.notes, fineBreakdown: row.return_fine_breakdown ?? null })),
      lostBooks: lostRows.map((row) => {
        const deadlineDays = lostSettings?.replacementDeadlineDays ?? null
        const awaitingCopy = row.report_status === 'Confirmed' && row.charge_resolution === 'Awaiting Replacement'
        const verifiedTime = row.verified_at ? new Date(String(row.verified_at)).getTime() : Number.NaN
        const replacementDueAt = awaitingCopy && deadlineDays && Number.isFinite(verifiedTime)
          ? new Date(verifiedTime + deadlineDays * 86_400_000).toISOString()
          : null
        return {
          lostBookReportId: Number(row.lost_book_report_id), transactionId: Number(row.transaction_id), titleId: row.title_id ? Number(row.title_id) : null, title: String(row.title), status: String(row.report_status), chargeResolution: String(row.charge_resolution), resolutionReason: row.resolution_reason ? String(row.resolution_reason) : null, quotationId: row.current_quotation_id ? Number(row.current_quotation_id) : null, quotedAmount: row.current_quotation_amount === null ? null : Number(row.current_quotation_amount), titlePrice: row.title_price === null || row.title_price === undefined || Number(row.title_price) <= 0 ? null : Number(row.title_price), replacementCharge: Number(row.replacement_charge), paymentStatus: String(row.payment_status), reportedAt: row.reported_at, verifiedAt: row.verified_at, replacementDeadlineDays: awaitingCopy ? deadlineDays : null, replacementDueAt,
        }
      }),
      activeOverride: activeOverride ? { overrideId: Number(activeOverride.clearance_override_id), status: String(activeOverride.override_status), reason: String(activeOverride.reason), appliedAt: activeOverride.applied_at, expiresAt: activeOverride.expires_at, appliedBy: String(activeOverride.applied_by) } : null,
      overrideHistory: historyRows.map((row) => ({ overrideId: Number(row.clearance_override_id), status: String(row.override_status), reason: String(row.reason), appliedAt: row.applied_at, expiresAt: row.expires_at, revokedAt: row.revoked_at, revocationReason: row.revocation_reason, appliedBy: String(row.applied_by), revokedBy: row.revoked_by ? String(row.revoked_by) : null })),
    }
  }

  return {
    compute,
    async activeStudentSummary(actor?: ClearanceActor) {
      const students = (await (actor ? projectedStudents(actor) : aggregateStudents())).filter(item => item.student.accountStatus === 'Active')
      return {
        cleared: students.filter(item => item.status === 'Cleared').length,
        notCleared: students.filter(item => item.status === 'Not Cleared').length,
        unknown: students.filter(item => !['Cleared', 'Not Cleared'].includes(item.status)).length,
      }
    },
    async mine(actor: ClearanceActor, updateCache = true) {
      const userId = await linkedUserId(database, actorAccountId(actor))
      const preview = database === db && localPaymentPreview && ['Student','Faculty'].includes(String(actor.role)) ? localPaymentPreview : null
      const credits = options.previewCredits ? await options.previewCredits(actor) : preview ? await preview.credits(actor) : []
      // Never write a simulated Cleared state into the school's official cache.
      return compute(userId, updateCache && !preview && !options.previewCredits, credits)
    },

    async list(actor: ClearanceActor, query: Record<string, unknown>) {
      requireStaff(actor)
      const page = Math.max(1, Math.trunc(Number(query.page) || 1))
      const limit = Math.min(100, Math.max(1, Math.trunc(Number(query.limit) || 25)))
      const search = typeof query.search === 'string' ? query.search.trim().slice(0, 100) : ''
      const offset = (page - 1) * limit
      const [all, [pendingLostRows]] = await Promise.all([
        projectedStudents(actor),
        database.execute<RowDataPacket[]>(
          `SELECT l.lost_book_report_id,l.user_id,l.reported_at,u.school_id,u.full_name,u.user_role,
                  COALESCE(t.title,m.title) AS title
             FROM lost_book_reports l
             INNER JOIN users u ON u.user_id=l.user_id
             INNER JOIN borrow_transactions bt ON bt.transaction_id=l.transaction_id
             INNER JOIN materials m ON m.material_id=bt.material_id
             LEFT JOIN physical_copies pc ON pc.physical_copy_id=bt.physical_copy_id
             LEFT JOIN titles t ON t.title_id=pc.title_id
            WHERE l.report_status='Pending'
            ORDER BY l.reported_at ASC,l.lost_book_report_id ASC`,
        ),
      ])
      const normalized = search.toLocaleLowerCase('en-US')
      const standing = String(query.status ?? '')
      const activeOnly = String(query.active ?? '') === '1'
      const filtered = all.filter(item =>
        (!normalized || `${item.student.name} ${item.student.schoolId}`.toLocaleLowerCase('en-US').includes(normalized))
        && (!standing || item.status === standing)
        && (!activeOnly || item.student.accountStatus === 'Active'))
      const items = filtered.slice(offset, offset + limit)
      const total = filtered.length
      return {
        summary: { totalStudents: all.length, cleared: all.filter((item) => item.status === 'Cleared').length, pending: all.filter((item) => item.status !== 'Cleared').length, activeOverrides: all.filter((item) => item.activeOverride).length },
        pendingLostReports: pendingLostRows.map((row) => ({
          lostBookReportId: Number(row.lost_book_report_id), userId: Number(row.user_id),
          schoolId: String(row.school_id), borrowerName: String(row.full_name),
          role: String(row.user_role), title: String(row.title), reportedAt: row.reported_at,
        })),
        items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      }
    },

    async exportRows(actor: ClearanceActor) { requireStaff(actor); return projectedStudents(actor) },

    async detail(actor: ClearanceActor, userIdValue: unknown) { requireStaff(actor); return staffCompute(actor,positiveId(userIdValue, 'Student ID')) },

    async applyOverride(actor: ClearanceActor, userIdValue: unknown, body: unknown) {
      requireStaff(actor)
      const userId = positiveId(userIdValue, 'Student ID')
      const input = validateOverride(body)
      const staffUserId = await linkedUserId(database, actorAccountId(actor))
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const [result] = await connection.execute<ResultSetHeader>(
          `INSERT INTO clearance_overrides(user_id,override_status,reason,applied_by_user_id,applied_at,expires_at)
           VALUES (?,?,?,?,NOW(),?)`, [userId, input.status, input.reason, staffUserId, input.expiresAt],
        )
        const overrideId = Number(result.insertId)
        // A user who is not a Student or Faculty makes compute throw 404, which rolls the override back.
        const clearance = await staffCompute(actor, userId, connection)
        await notifyClearanceChange(connection, userId, overrideId, 'granted', clearance.status)
        await connection.commit()
        return { overrideId, clearance }
      } catch (error) { await connection.rollback(); throw error } finally { connection.release() }
    },

    async revokeOverride(actor: ClearanceActor, userIdValue: unknown, overrideIdValue: unknown, body: unknown) {
      requireStaff(actor)
      const userId = positiveId(userIdValue, 'Student ID')
      const overrideId = positiveId(overrideIdValue, 'Override ID')
      const input = validateRevocation(body)
      const staffUserId = await linkedUserId(database, actorAccountId(actor))
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const [result] = await connection.execute<ResultSetHeader>(
          `UPDATE clearance_overrides SET revoked_by_user_id=?,revoked_at=NOW(),revocation_reason=?
            WHERE clearance_override_id=? AND user_id=? AND revoked_at IS NULL`, [staffUserId, input.reason, overrideId, userId],
        )
        // Nothing changed: already revoked, so no notice and the catch rolls back.
        if (!result.affectedRows) throw new HttpError(404, 'CLEARANCE_OVERRIDE_NOT_FOUND', 'The active override was not found.')
        // Recomputed inside the transaction: another active override or the computed standing, not the revoked status.
        const clearance = await staffCompute(actor, userId, connection)
        await notifyClearanceChange(connection, userId, overrideId, 'revoked', clearance.status)
        await connection.commit()
        return clearance
      } catch (error) { await connection.rollback(); throw error } finally { connection.release() }
    },

    async reportLost(actor: ClearanceActor, transactionIdValue: unknown) {
      const staffReport = actor.role === 'Librarian'
      if (!staffReport && !['Student', 'Faculty'].includes(String(actor.role))) throw new HttpError(403, 'LOST_BOOK_REPORT_FORBIDDEN', 'Only the borrower or library staff can report a lost book.')
      const transactionId = positiveId(transactionIdValue, 'Transaction ID')
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const userId = await linkedUserId(connection, actorAccountId(actor))
        const [rows] = await connection.execute<RowDataPacket[]>(
          `SELECT bt.transaction_id,bt.user_id,bt.physical_copy_id,bt.transaction_status,
                  COALESCE(t.title,m.title) AS title
             FROM borrow_transactions bt INNER JOIN materials m ON m.material_id=bt.material_id
             LEFT JOIN physical_copies pc ON pc.physical_copy_id=bt.physical_copy_id
             LEFT JOIN titles t ON t.title_id=pc.title_id
            WHERE bt.transaction_id=? LIMIT 1 ${forUpdate('bt')}`, [transactionId],
        )
        const loan = rows[0]
        if (!loan || (!staffReport && Number(loan.user_id) !== userId)) throw new HttpError(404, 'LOST_BOOK_LOAN_NOT_FOUND', 'The active borrowing record was not found.')
        if (!['Borrowed', 'Overdue'].includes(String(loan.transaction_status))) throw new HttpError(422, 'LOST_BOOK_REPORT_INVALID', 'Only a currently borrowed or overdue book can be reported lost.')
        const [existing] = await connection.execute<RowDataPacket[]>('SELECT lost_book_report_id,report_status FROM lost_book_reports WHERE transaction_id=? LIMIT 1 FOR UPDATE', [transactionId])
        if (existing[0]) {
          if (existing[0].report_status === 'Pending') {
            await connection.commit()
            return { lostBookReportId: Number(existing[0].lost_book_report_id), status: 'Pending', alreadyReported: true }
          }
          throw new HttpError(409, 'LOST_BOOK_ALREADY_REPORTED', 'This book has already been reported lost.')
        }
        const [insert] = await connection.execute<ResultSetHeader>(
          `INSERT INTO lost_book_reports(transaction_id,user_id,physical_copy_id,purchase_price_snapshot,replacement_charge,reported_at)
           VALUES (?,?,?,NULL,0,NOW())`, [transactionId, loan.user_id, loan.physical_copy_id],
        )
        await connection.execute('UPDATE borrow_transactions SET reported_lost_at=NOW(),updated_at=NOW() WHERE transaction_id=?', [transactionId])
        await connection.execute(
          `INSERT INTO admin_notifications(event_type,actor_user_id,borrow_transaction_id,message_title,message_body)
           VALUES ('lost_book_reported',?,?, 'Lost book reported',?)`, [userId, transactionId, `${loan.title} was reported lost by ${staffReport ? 'library staff' : 'its borrower'}.`],
        )
        await connection.execute(
          `INSERT INTO notifications(user_id,message_title,message_body,trigger_type,source_type,source_id,action_path,priority,dedupe_key,scheduled_for,delivered_at)
           SELECT DISTINCT a.user_id,'Lost book reported',?,'Lost Book','Lost Book Report',?::bigint,
             '/librarian/clearance','Urgent',?,NOW(),NOW()
           FROM accounts a JOIN users u ON u.user_id=a.user_id
           WHERE a.role='Librarian' AND a.account_status='Active' AND u.account_status='Active'
           ON CONFLICT (user_id,dedupe_key) DO NOTHING`,
          [`${loan.title} was reported lost. Review the report before confirming any charge.`, insert.insertId, `lost-report:${insert.insertId}:staff`],
        )
        await connection.execute(
          `INSERT INTO notifications(user_id,message_title,message_body,trigger_type,source_type,source_id,action_path,priority,dedupe_key,scheduled_for,delivered_at)
           VALUES (?, 'Lost book report received', ?, 'Lost Book','Lost Book Report',?,CASE WHEN (SELECT user_role FROM users WHERE user_id=?)='Faculty' THEN '/faculty/clearance' ELSE '/student/clearance' END,'Urgent',?,NOW(),NOW())
          ON CONFLICT (user_id, dedupe_key) DO NOTHING`,
          [loan.user_id, `${loan.title} has been reported lost. Library staff will verify the report and replacement charge.`, insert.insertId, loan.user_id, `lost-report:${insert.insertId}:pending`],
        )
        await connection.commit()
        return { lostBookReportId: Number(insert.insertId), status: 'Pending' }
      } catch (error) { await connection.rollback(); throw error } finally { connection.release() }
    },

    async decideLost(actor: ClearanceActor, reportIdValue: unknown, body: unknown) {
      requireLibrarian(actor)
      const reportId = positiveId(reportIdValue, 'Lost-book report ID')
      const input = validateLostDecision(body)
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const staffUserId = await linkedUserId(connection, actorAccountId(actor))
        const [rows] = await connection.execute<RowDataPacket[]>(
          `SELECT l.*,bt.material_id,bt.physical_copy_id,COALESCE(t.title,m.title) AS title,COALESCE(pc.cost_php, t.purchase_price) AS title_price,
                  q.quotation_id AS current_quotation_id,q.quoted_amount AS current_quotation_amount
             FROM lost_book_reports l INNER JOIN borrow_transactions bt ON bt.transaction_id=l.transaction_id
             INNER JOIN materials m ON m.material_id=bt.material_id
             LEFT JOIN physical_copies pc ON pc.physical_copy_id=bt.physical_copy_id
             LEFT JOIN titles t ON t.title_id=pc.title_id
             LEFT JOIN book_quotations q ON q.quotation_id=(SELECT MAX(q2.quotation_id) FROM book_quotations q2 WHERE q2.title_id=t.title_id)
            WHERE l.lost_book_report_id=? LIMIT 1 ${forUpdate('l')}`, [reportId],
        )
        const report = rows[0]
        if (!report) throw new HttpError(404, 'LOST_BOOK_REPORT_NOT_FOUND', 'The lost-book report was not found.')
        if (report.report_status !== 'Pending') throw new HttpError(422, 'LOST_BOOK_ALREADY_REVIEWED', 'This lost-book report has already been reviewed.')
        if (input.status === 'Confirmed') {
          const settings = await readLostBookSettings(connection)
          const replace = input.resolution === 'Replace'
          const isCustom = input.resolution === 'Custom'
          const customOption = isCustom
            ? settings.customSettlementOptions.find((opt) => opt.id === input.customSettlementOptionId && opt.enabled) ?? null
            : null
          if (replace && !settings.allowReplaceCopy) {
            throw new HttpError(422, 'LOST_BOOK_REPLACE_DISABLED', 'Physical copy replacement is currently disabled in Library setup → Lost-book rules.')
          }
          if (input.resolution === 'Pay' && !settings.allowPayBookPrice) {
            throw new HttpError(422, 'LOST_BOOK_PAY_DISABLED', 'Paying the original book price is currently disabled in Library setup → Lost-book rules.')
          }
          if (isCustom && !customOption) {
            throw new HttpError(422, 'LOST_BOOK_CUSTOM_OPTION_INVALID', 'That custom settlement option is not enabled in Library setup → Lost-book rules.')
          }
          const nonChargeSettlement = replace || isCustom
          // Ethan, 2026-11-11: a lost book is charged its book price, no extra fee. A supplier quotation is used only when the title has no price.
          // Revisions 2026-11-20: the librarian enters or confirms the price before confirming, or chooses a replacement copy / custom settlement instead.
          const titlePrice = report.title_price === null || report.title_price === undefined ? 0 : Number(report.title_price)
          const listedPrice = Number.isFinite(titlePrice) && titlePrice > 0 ? titlePrice : null
          const bookPrice = nonChargeSettlement ? listedPrice : input.bookPrice ?? listedPrice
          if (!nonChargeSettlement && bookPrice === null && !settings.allowSupplierQuotationFallback) {
            throw new HttpError(422, 'LOST_BOOK_QUOTATION_DISABLED', 'Supplier quotation fallback is disabled in Library setup → Lost-book rules. Enter the book price before confirming.')
          }
          const quoted = report.current_quotation_amount === null ? null : Number(report.current_quotation_amount)
          const hasQuotation = !nonChargeSettlement && bookPrice === null && Boolean(report.current_quotation_id && quoted && quoted > 0)
          const charge = nonChargeSettlement ? null : bookPrice ?? (hasQuotation ? quoted : null)
          const deadlineClause = replace && settings.replacementDeadlineDays
            ? ` within ${settings.replacementDeadlineDays} ${settings.replacementDeadlineDays === 1 ? 'day' : 'days'}`
            : ''
          await connection.execute(
            `UPDATE lost_book_reports SET report_status='Confirmed',quotation_id=?,purchase_price_snapshot=?,replacement_charge=?,charge_resolution=?,
               custom_settlement_option_id=?,custom_settlement_label=?,
               verified_by_user_id=?,verified_at=NOW(),staff_notes=?,updated_at=NOW() WHERE lost_book_report_id=?`,
            [
              hasQuotation ? report.current_quotation_id : null,
              bookPrice,
              charge ?? 0,
              nonChargeSettlement ? 'Awaiting Replacement' : bookPrice !== null ? 'Book Price' : hasQuotation ? 'Quoted' : 'Awaiting Quotation',
              customOption?.id ?? null,
              customOption?.label ?? null,
              staffUserId,
              input.notes,
              reportId,
            ],
          )
          await connection.execute("UPDATE borrow_transactions SET transaction_status='Lost',lost_confirmed_at=NOW(),updated_at=NOW() WHERE transaction_id=?", [report.transaction_id])
          if (report.physical_copy_id) {
            const archiveReason = `Confirmed lost book report #${reportId}${replace ? ' (awaiting replacement copy)' : ''}`
            await connection.execute(
              `UPDATE physical_copies
                  SET condition_status='Lost',
                      lifecycle_status='Archived',
                      availability_status='Archived',
                      archived_at=NOW(),
                      archive_reason=?,
                      row_version=row_version+1,
                      updated_at=NOW()
                WHERE physical_copy_id=?`,
              [archiveReason, report.physical_copy_id],
            )
            await connection.execute(
              `INSERT INTO inventory_audit_events
                 (physical_copy_id, barcode_snapshot, event_type, previous_availability, new_availability,
                  action_reason, verified_by_user_id, verified_by_label)
               SELECT pc.physical_copy_id, pc.barcode, 'Archived', 'Borrowed', 'Archived', ?, ?, COALESCE(u.full_name, 'Librarian')
                 FROM physical_copies pc
                 LEFT JOIN users u ON u.user_id = ?
                WHERE pc.physical_copy_id = ?`,
              [archiveReason, staffUserId, staffUserId, report.physical_copy_id],
            )
          }
          await connection.execute("UPDATE materials SET availability_status='Unavailable',updated_at=NOW() WHERE material_id=?", [report.material_id])
          await connection.execute(
            `INSERT INTO admin_notifications(event_type,actor_user_id,borrow_transaction_id,message_title,message_body)
             VALUES ('lost_book_confirmed',?,?, 'Lost book confirmed',?)`,
            [
              report.user_id,
              report.transaction_id,
              customOption
                ? `${report.title} was confirmed lost. Settlement option: ${customOption.label}.`
                : replace
                  ? `${report.title} was confirmed lost. The borrower will bring a replacement copy${deadlineClause}; no charge is due.`
                  : charge !== null
                    ? `${report.title} was confirmed lost. Replacement charge: PHP ${charge.toFixed(2)}.`
                    : `${report.title} was confirmed lost. Staff are awaiting a supplier quotation before assessing a charge.`,
            ],
          )
          await connection.execute(
            `INSERT INTO notifications(user_id,message_title,message_body,trigger_type,source_type,source_id,action_path,priority,dedupe_key,scheduled_for,delivered_at)
             VALUES (?, ?, ?, 'Lost Book','Lost Book Report',?,CASE WHEN (SELECT user_role FROM users WHERE user_id=?)='Faculty' THEN '/faculty/clearance' ELSE '/student/clearance' END,'Urgent',?,NOW(),NOW())
          ON CONFLICT (user_id, dedupe_key) DO NOTHING`,
            [
              report.user_id,
              customOption ? 'Lost book settlement confirmed' : 'Lost book charge confirmed',
              customOption
                ? `${report.title} was confirmed lost. Settlement option: ${customOption.label}. Please coordinate with the circulation desk to complete settlement.`
                : replace
                  ? `${report.title} was confirmed lost. Bring a replacement copy of the same book to the library${deadlineClause}; no charge is due.`
                  : charge !== null
                    ? `${report.title} was confirmed lost. Replacement charge: PHP ${charge.toFixed(2)}.`
                    : `${report.title} was confirmed lost. Awaiting a supplier quotation; no charge has been assessed.`,
              reportId,
              report.user_id,
              `lost-report:${reportId}:confirmed`,
            ],
          )
        } else {
          await connection.execute(
            `UPDATE lost_book_reports SET report_status='Rejected',verified_by_user_id=?,verified_at=NOW(),staff_notes=?,updated_at=NOW()
              WHERE lost_book_report_id=?`, [staffUserId, input.notes, reportId],
          )
          await connection.execute('UPDATE borrow_transactions SET reported_lost_at=NULL,updated_at=NOW() WHERE transaction_id=?', [report.transaction_id])
          await connection.execute(
            `INSERT INTO notifications(user_id,message_title,message_body,trigger_type,source_type,source_id,action_path,priority,dedupe_key,scheduled_for,delivered_at)
             VALUES (?, 'Lost book report rejected', ?, 'Lost Book','Lost Book Report',?,CASE WHEN (SELECT user_role FROM users WHERE user_id=?)='Faculty' THEN '/faculty/borrowing' ELSE '/student/borrowing' END,'Important',?,NOW(),NOW())
          ON CONFLICT (user_id, dedupe_key) DO NOTHING`,
            [report.user_id, `${report.title} remains an active loan. Please coordinate with the library if this is incorrect.`, reportId, report.user_id, `lost-report:${reportId}:rejected`],
          )
        }
        await connection.commit()
        return { lostBookReportId: reportId, status: input.status }
      } catch (error) { await connection.rollback(); throw error } finally { connection.release() }
    },

    async resolveLost(actor: ClearanceActor, reportIdValue: unknown, body: unknown) {
      requireLibrarian(actor)
      const reportId = positiveId(reportIdValue, 'Lost-book report ID')
      const input = body && typeof body === 'object' ? body as Record<string, unknown> : {}
      const action = String(input.action ?? '')
      const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 500) : ''
      if (!['Charge', 'Waive'].includes(action)) throw new HttpError(422, 'LOST_BOOK_RESOLUTION_INVALID', 'Choose a quotation charge or documented non-monetary resolution.')
      if (action === 'Waive' && reason.length < 10) throw new HttpError(422, 'LOST_BOOK_RESOLUTION_REASON_REQUIRED', 'Explain the non-monetary resolution in at least 10 characters.')
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const [rows] = await connection.execute<RowDataPacket[]>(
          `SELECT l.*,t.title_id,COALESCE(t.title,m.title) AS title,q.quotation_id AS current_quotation_id,q.quoted_amount AS current_quotation_amount
             FROM lost_book_reports l JOIN borrow_transactions bt ON bt.transaction_id=l.transaction_id
             JOIN materials m ON m.material_id=bt.material_id LEFT JOIN physical_copies pc ON pc.physical_copy_id=bt.physical_copy_id
             LEFT JOIN titles t ON t.title_id=pc.title_id
             LEFT JOIN book_quotations q ON q.quotation_id=(SELECT MAX(q2.quotation_id) FROM book_quotations q2 WHERE q2.title_id=t.title_id)
            WHERE l.lost_book_report_id=? LIMIT 1 ${forUpdate('l')}`, [reportId])
        const report = rows[0]
        if (!report || report.report_status !== 'Confirmed') throw new HttpError(422, 'LOST_BOOK_RESOLUTION_INVALID', 'Confirm the lost book before resolving its charge.')
        // An unpaid book-price charge may be waived (for example a wrong price or a book found), never re-charged from a quotation.
        const waivableBookPrice = action === 'Waive' && report.charge_resolution === 'Book Price' && report.payment_status === 'Unpaid'
        if (report.charge_resolution !== 'Awaiting Quotation' && !waivableBookPrice) throw new HttpError(422, 'LOST_BOOK_ALREADY_RESOLVED', 'This lost-book charge has already been resolved.')
        const actorId = await linkedUserId(connection, actorAccountId(actor))
        if (action === 'Charge') {
          const quoted = Number(report.current_quotation_amount)
          if (!report.current_quotation_id || !Number.isFinite(quoted) || quoted <= 0) throw new HttpError(422, 'LOST_BOOK_QUOTATION_REQUIRED', 'Record a supplier quotation before assessing a charge.')
          await connection.execute("UPDATE lost_book_reports SET quotation_id=?,replacement_charge=?,charge_resolution='Quoted',resolution_reason=?,updated_at=NOW() WHERE lost_book_report_id=?", [report.current_quotation_id, quoted, reason || null, reportId])
        } else {
          await connection.execute("UPDATE lost_book_reports SET charge_resolution='Waived',replacement_charge=0,resolution_reason=?,updated_at=NOW() WHERE lost_book_report_id=?", [reason, reportId])
        }
        const message = action === 'Charge' ? `${report.title}: replacement charge confirmed from supplier quotation.` : `${report.title}: no monetary replacement charge is due. ${reason}`
        await connection.execute(`INSERT INTO notifications(user_id,message_title,message_body,trigger_type,source_type,source_id,action_path,priority,dedupe_key,scheduled_for,delivered_at)
          VALUES (?, 'Lost book resolution', ?, 'Lost Book','Lost Book Report',?,CASE WHEN (SELECT user_role FROM users WHERE user_id=?)='Faculty' THEN '/faculty/clearance' ELSE '/student/clearance' END,'Important',?,NOW(),NOW())
          ON CONFLICT (user_id, dedupe_key) DO NOTHING`,
        [report.user_id, message, reportId, report.user_id, `lost-report:${reportId}:resolution`])
        await connection.execute("INSERT INTO admin_notifications(event_type,actor_user_id,borrow_transaction_id,message_title,message_body) VALUES ('lost_book_resolved',?,?, 'Lost book resolved',?)", [actorId, report.transaction_id, message])
        await connection.commit()
        return { lostBookReportId: reportId, chargeResolution: action === 'Charge' ? 'Quoted' : 'Waived' }
      } catch (error) { await connection.rollback(); throw error } finally { connection.release() }
    },

    /** The borrower brought a replacement copy: it goes on the shelf under the lost copy's barcode and the report closes. */
    async replaceLostCopy(actor: ClearanceActor, reportIdValue: unknown) {
      requireLibrarian(actor)
      const reportId = positiveId(reportIdValue, 'Lost-book report ID')
      const connection = await database.getConnection()
      try {
        await connection.beginTransaction()
        const staffUserId = await linkedUserId(connection, actorAccountId(actor))
        const [rows] = await connection.execute<RowDataPacket[]>(
          `SELECT l.*,bt.material_id,bt.physical_copy_id,pc.title_id,COALESCE(t.title,m.title) AS title
             FROM lost_book_reports l INNER JOIN borrow_transactions bt ON bt.transaction_id=l.transaction_id
             INNER JOIN materials m ON m.material_id=bt.material_id
             LEFT JOIN physical_copies pc ON pc.physical_copy_id=bt.physical_copy_id
             LEFT JOIN titles t ON t.title_id=pc.title_id
            WHERE l.lost_book_report_id=? LIMIT 1 ${forUpdate('l')}`, [reportId])
        const report = rows[0]
        if (!report) throw new HttpError(404, 'LOST_BOOK_REPORT_NOT_FOUND', 'The lost-book report was not found.')
        if (report.report_status !== 'Confirmed' || report.charge_resolution !== 'Awaiting Replacement') throw new HttpError(422, 'LOST_BOOK_NOT_AWAITING_REPLACEMENT', 'This lost book is not waiting for a replacement copy.')
        if (!report.physical_copy_id) throw new HttpError(422, 'LOST_BOOK_COPY_UNKNOWN', 'This loan has no recorded copy to replace. Add the replacement as a new copy.')
        await connection.execute("UPDATE physical_copies SET condition_status='Good',lifecycle_status='Active',availability_status='Available',archived_at=NULL,archive_reason=NULL,row_version=row_version+1,updated_at=NOW() WHERE physical_copy_id=?", [report.physical_copy_id])
        await connection.execute(
          `INSERT INTO inventory_audit_events
             (physical_copy_id, barcode_snapshot, event_type, previous_availability, new_availability,
              action_reason, verified_by_user_id, verified_by_label)
           SELECT pc.physical_copy_id, pc.barcode, 'Restored', 'Archived', 'Available', ?, ?, COALESCE(u.full_name, 'Librarian')
             FROM physical_copies pc
             LEFT JOIN users u ON u.user_id = ?
            WHERE pc.physical_copy_id = ?`,
          [`Replacement copy received for lost book report #${reportId}`, staffUserId, staffUserId, report.physical_copy_id],
        )
        await connection.execute("UPDATE materials SET availability_status='Available',updated_at=NOW() WHERE material_id=?", [report.material_id])
        await connection.execute("UPDATE lost_book_reports SET charge_resolution='Replaced',replacement_received_at=NOW(),replacement_received_by_user_id=?,updated_at=NOW() WHERE lost_book_report_id=?", [staffUserId, reportId])
        if (report.title_id) await allocateWaitingRequests(connection, Number(report.title_id))
        const message = `${report.title}: your replacement copy was received. Nothing more is due for this lost book.`
        await connection.execute(`INSERT INTO notifications(user_id,message_title,message_body,trigger_type,source_type,source_id,action_path,priority,dedupe_key,scheduled_for,delivered_at)
          VALUES (?, 'Replacement copy received', ?, 'Lost Book','Lost Book Report',?,CASE WHEN (SELECT user_role FROM users WHERE user_id=?)='Faculty' THEN '/faculty/clearance' ELSE '/student/clearance' END,'Important',?,NOW(),NOW())
          ON CONFLICT (user_id, dedupe_key) DO NOTHING`, [report.user_id, message, reportId, report.user_id, `lost-report:${reportId}:replaced`])
        await connection.execute("INSERT INTO admin_notifications(event_type,actor_user_id,borrow_transaction_id,message_title,message_body) VALUES ('lost_book_replaced',?,?, 'Lost book replaced',?)", [staffUserId, report.transaction_id, `${report.title}: replacement copy received and put back on the shelf.`])
        await connection.commit()
        return { lostBookReportId: reportId, chargeResolution: 'Replaced', physicalCopyId: Number(report.physical_copy_id) }
      } catch (error) { await connection.rollback(); throw error } finally { connection.release() }
    },

    async settleLostCharge(actor: ClearanceActor, reportIdValue: unknown) {
      requireLibrarian(actor)
      const reportId = positiveId(reportIdValue, 'Lost-book report ID')
      const [rows] = await database.execute<RowDataPacket[]>(
        "SELECT replacement_charge FROM lost_book_reports WHERE lost_book_report_id=? AND report_status='Confirmed' AND charge_resolution IN ('Quoted','Book Price') AND payment_status='Unpaid' AND replacement_charge>0 LIMIT 1", [reportId],
      )
      if (!rows[0]) throw new HttpError(422, 'LOST_BOOK_PAYMENT_INVALID', 'The confirmed unpaid replacement charge was not found.')
      return createFinesService(database).recordCashPayment(actor, {
        requestKey: `clearance-lost-${reportId}-${Date.now()}`,
        allocations: [{ lostBookReportId: reportId, amount: Number(rows[0].replacement_charge) }],
        notes: 'Lost-book replacement payment recorded from clearance management.',
      })
    },
  }
}

export const clearanceService = createClearanceService()
