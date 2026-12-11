import { createHash } from 'node:crypto'
import type { PoolConnection } from '../../config/db.js'
import { localTimestamp } from '../attendance/attendance-intervals.ts'
import { calculateOperatingFine, loadFineContext } from './fine-calculator.ts'
import { isFineExemptRole } from './fine-exemption.ts'

export type OverdueFineBreakdown = {
  mode: 'estimated' | 'finalized'
  currency: 'PHP'
  timezone: 'Asia/Manila'
  isOverdue: boolean
  dueAt: string
  evaluatedAt: string
  policyVersionId: number | null
  hourlyRate: number
  dailyRate: number
  maximumFine: number
  totalBillableHours: number
  hourlySubtotal: number
  billableDays: number
  dailySubtotal: number
  combinedBeforeCap: number
  capAdjustment: number
  capApplied: boolean
  finalAmount: number
  hourlyByDate: ReturnType<typeof calculateOperatingFine>['hourlyByDate']
  notes: string | null
}

export async function evaluateLoanFine(
  connection: PoolConnection,
  dueValue: unknown,
  borrowerRole: unknown,
  evaluatedAt: Date,
  mode: OverdueFineBreakdown['mode'],
) {
  if (dueValue == null) return null
  const dueAt = new Date(localTimestamp(dueValue))
  if (!Number.isFinite(dueAt.getTime())) return null
  const context = await loadFineContext(connection, dueAt, evaluatedAt)
  const policy = context.policyFor(dueAt)
  const exempt = isFineExemptRole(borrowerRole)
  const charge = calculateOperatingFine(dueAt, exempt ? dueAt : evaluatedAt, policy, context.calendar)
  const breakdown: OverdueFineBreakdown = {
    mode,
    currency: 'PHP',
    timezone: 'Asia/Manila',
    isOverdue: evaluatedAt > dueAt,
    dueAt: dueAt.toISOString(),
    evaluatedAt: evaluatedAt.toISOString(),
    policyVersionId: policy.versionId ?? null,
    hourlyRate: policy.hourlyRate,
    dailyRate: policy.dailyRate,
    maximumFine: policy.maximumPenalty,
    totalBillableHours: charge.totalBillableHours,
    hourlySubtotal: charge.hourlySubtotal,
    billableDays: charge.billableDays,
    dailySubtotal: charge.dailySubtotal,
    combinedBeforeCap: charge.rawAmount,
    capAdjustment: charge.capAdjustment,
    capApplied: charge.capApplied,
    finalAmount: charge.amount,
    hourlyByDate: charge.hourlyByDate,
    notes: exempt ? 'This borrower is exempt from overdue fines.' : null,
  }
  return { breakdown, charge }
}

/** Compare the amounts and billable units that staff reviewed. Elapsed minutes alone do not change the charge. */
export function loanFineReviewToken(transactionId: number, fine: OverdueFineBreakdown | null) {
  if (!fine) return null
  const reviewed = [transactionId, fine.dueAt, fine.isOverdue, fine.policyVersionId, fine.hourlyRate, fine.dailyRate,
    fine.maximumFine, fine.finalAmount, fine.notes, fine.hourlyByDate.map((day) => [day.date, day.billableHours, day.subtotal, day.dailyCharge])]
  return createHash('sha256').update(JSON.stringify(reviewed)).digest('hex')
}
