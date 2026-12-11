export type OverdueFineHourRow = {
  date: string
  operatingHours: string | null
  billableMinutes: number | null
  billableHours: number
  rate: number
  subtotal: number
  dailyCharge: number | null
  closedReason?: string | null
}

export type OverdueFineBreakdown = {
  currency: string
  timezone: string
  mode: 'estimated' | 'finalized'
  isOverdue: boolean
  dueAt: string | null
  evaluatedAt: string | null
  hourlyRate: number
  dailyRate: number
  maximumFine: number | null
  totalBillableHours: number
  hourlySubtotal: number
  billableDays: number
  dailySubtotal: number
  combinedBeforeCap: number
  capAdjustment: number
  capApplied: boolean
  finalAmount: number
  hourlyByDate: OverdueFineHourRow[]
  notes: string | null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(parsed) ? parsed : fallback
}

function nullableNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(parsed) ? parsed : null
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Normalizes an authoritative backend overdue fine breakdown object.
 * Never computes or estimates fines from client clocks.
 */
export function normalizeFineBreakdown(raw: unknown): OverdueFineBreakdown | null {
  const rec = asRecord(raw)
  if (!rec) return null

  const rawRows = Array.isArray(rec.hourlyByDate)
    ? rec.hourlyByDate
    : Array.isArray(rec.hourly_by_date)
      ? rec.hourly_by_date
      : Array.isArray(rec.hoursByDate)
        ? rec.hoursByDate
        : Array.isArray(rec.hours_by_date)
          ? rec.hours_by_date
          : []

  const hourlyByDate: OverdueFineHourRow[] = rawRows
    .map((entry): OverdueFineHourRow | null => {
      const row = asRecord(entry)
      if (!row) return null
      const date = str(row.date) ?? str(row.operatingDate) ?? str(row.operating_date)
      if (!date) return null
      return {
        date,
        operatingHours:
          str(row.operatingHours) ?? str(row.operating_hours) ?? str(row.operatingWindow) ?? str(row.operating_window),
        billableMinutes: nullableNum(row.billableMinutes ?? row.billable_minutes),
        billableHours: num(row.billableHours ?? row.billable_hours ?? row.hours, 0),
        rate: num(row.rate ?? row.hourlyRate ?? row.hourly_rate, num(rec.hourlyRate ?? rec.hourly_rate, 0)),
        subtotal: num(row.subtotal ?? row.hourlySubtotal ?? row.hourly_subtotal ?? row.amount, 0),
        dailyCharge: nullableNum(row.dailyCharge ?? row.daily_charge),
        closedReason: str(row.closedReason ?? row.closed_reason),
      }
    })
    .filter((row): row is OverdueFineHourRow => row !== null)

  const hourlyRate = num(rec.hourlyRate ?? rec.hourly_rate, 0)
  const dailyRate = num(rec.dailyRate ?? rec.daily_rate, 0)
  const totalBillableHours = num(rec.totalBillableHours ?? rec.total_billable_hours, 0)
  const hourlySubtotal = num(rec.hourlySubtotal ?? rec.hourly_subtotal, 0)
  const billableDays = num(rec.billableDays ?? rec.billable_days, 0)
  const dailySubtotal = num(rec.dailySubtotal ?? rec.daily_subtotal, 0)
  const combinedBeforeCap = num(
    rec.combinedBeforeCap ?? rec.combined_before_cap,
    hourlySubtotal + dailySubtotal,
  )
  const maximumFine = nullableNum(rec.maximumFine ?? rec.maximum_fine ?? rec.maxFine ?? rec.max_fine)
  const finalAmount = num(
    rec.finalAmount ?? rec.final_amount ?? rec.estimatedFine ?? rec.estimated_fine ?? rec.amount,
    combinedBeforeCap,
  )
  const capAdjustment = num(
    rec.capAdjustment ?? rec.cap_adjustment,
    Math.max(0, Number((combinedBeforeCap - finalAmount).toFixed(2))),
  )
  const modeRaw = str(rec.mode)
  const mode: 'estimated' | 'finalized' =
    modeRaw === 'finalized' || rec.isEstimate === false || rec.is_estimate === false
      ? 'finalized'
      : 'estimated'

  const isOverdue =
    typeof rec.isOverdue === 'boolean'
      ? rec.isOverdue
      : typeof rec.is_overdue === 'boolean'
        ? rec.is_overdue
        : finalAmount > 0 || totalBillableHours > 0 || billableDays > 0

  return {
    currency: str(rec.currency) ?? 'PHP',
    timezone: str(rec.timezone) ?? 'Asia/Manila',
    mode,
    isOverdue,
    dueAt: str(rec.dueAt ?? rec.due_at),
    evaluatedAt: str(rec.evaluatedAt ?? rec.evaluated_at ?? rec.proposedReturnAt ?? rec.returnedAt ?? rec.returned_at),
    hourlyRate,
    dailyRate,
    maximumFine,
    totalBillableHours,
    hourlySubtotal,
    billableDays,
    dailySubtotal,
    combinedBeforeCap,
    capAdjustment,
    capApplied: typeof rec.capApplied === 'boolean' ? rec.capApplied : capAdjustment > 0,
    finalAmount,
    hourlyByDate,
    notes: str(rec.notes ?? rec.policyNote ?? rec.policy_note),
  }
}

export function formatPhp(amount: number): string {
  return `₱${amount.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function formatManilaDateTime(value: string | null | undefined, fallback = 'Not recorded'): string {
  if (!value) return fallback
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

export function formatManilaDate(value: string | null | undefined, fallback = '—'): string {
  if (!value) return fallback
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+08:00` : value
  const parsed = new Date(normalized)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleDateString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}
