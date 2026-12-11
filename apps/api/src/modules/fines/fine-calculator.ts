import type { Pool, PoolConnection, RowDataPacket } from '../../config/db.js'
import { localTimestamp, manilaDate, manilaInstant, nextDate } from '../attendance/attendance-intervals.ts'
import { decodeClosureReason } from '../notifications/library-schedule.validation.ts'

export { manilaDate }

export type FinePolicy = { hourlyRate: number; dailyRate: number; maximumPenalty: number; versionId?: number }
export type FineCalendar = {
  openDays: ReadonlySet<number>
  closedDates: ReadonlySet<string>
  opensAt?: ReadonlyMap<number, string>
  closesAt?: ReadonlyMap<number, string>
  partialClosures?: ReadonlyMap<string, { startsAt: string; endsAt: string }>
}

type FineDay = {
  date: string
  operatingHours: string
  billableMinutes: number
  billableHours: number
  rate: number
  subtotal: number
  dailyCharge: number
}
type OperatingInterval = [opensAt: string, closesAt: string]

const DEFAULT_POLICY: FinePolicy = { hourlyRate: 2, dailyRate: 10, maximumPenalty: 500 }
const DEFAULT_OPEN_DAYS = new Set([1, 2, 3, 4, 5, 6])
const DEFAULT_OPENS_AT = '08:00:00'
const DEFAULT_CLOSES_AT = '17:00:00'
const MILLISECONDS_PER_MINUTE = 60_000
const MILLISECONDS_PER_HOUR = 60 * MILLISECONDS_PER_MINUTE
const CENTAVOS_PER_PESO = 100

function clockTime(value: string | undefined) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value ?? '')
  return match ? `${match[1]}:${match[2]}:${match[3] ?? '00'}` : null
}

function operatingIntervals(date: string, calendar: FineCalendar): OperatingInterval[] {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay() || 7
  if (!calendar.openDays.has(day) || calendar.closedDates.has(date)) return []
  const open = clockTime(calendar.opensAt?.get(day)) ?? DEFAULT_OPENS_AT
  const close = clockTime(calendar.closesAt?.get(day)) ?? DEFAULT_CLOSES_AT
  if (open >= close) return []

  const closure = calendar.partialClosures?.get(date)
  const startsAt = clockTime(closure?.startsAt)
  const endsAt = clockTime(closure?.endsAt)
  if (!startsAt || !endsAt || startsAt >= endsAt || endsAt <= open || startsAt >= close) return [[open, close]]
  const intervals: OperatingInterval[] = []
  if (open < startsAt) intervals.push([open, startsAt])
  if (endsAt < close) intervals.push([endsAt, close])
  return intervals
}

function displayTime(time: string) {
  return time.endsWith(':00') ? time.slice(0, 5) : time
}

function centavos(amount: number) {
  return Math.round(amount * CENTAVOS_PER_PESO)
}

export function calculateOperatingFine(
  dueAt: Date,
  evaluatedAt: Date,
  policy: FinePolicy = DEFAULT_POLICY,
  calendar: FineCalendar = { openDays: DEFAULT_OPEN_DAYS, closedDates: new Set() },
) {
  const hourlyRate = centavos(policy.hourlyRate)
  const dailyRate = centavos(policy.dailyRate)
  const hourlyByDate: FineDay[] = []
  let totalBillableHours = 0
  let billableDays = 0

  if (evaluatedAt > dueAt) {
    const dueDate = manilaDate(dueAt)
    const evaluatedDate = manilaDate(evaluatedAt)
    for (let date = dueDate; date <= evaluatedDate; date = nextDate(date)) {
      const intervals = operatingIntervals(date, calendar)
      if (!intervals.length) continue

      let elapsed = 0
      for (const [opensAt, closesAt] of intervals) {
        const start = Math.max(dueAt.getTime(), manilaInstant(date, opensAt).getTime())
        const end = Math.min(evaluatedAt.getTime(), manilaInstant(date, closesAt).getTime())
        elapsed += Math.max(0, end - start)
      }

      const hours = Math.ceil(elapsed / MILLISECONDS_PER_HOUR)
      const hasDailyCharge = date > dueDate
      if (!hours && !hasDailyCharge) continue
      totalBillableHours += hours
      if (hasDailyCharge) billableDays++
      hourlyByDate.push({
        date,
        operatingHours: intervals.map(([open, close]) => `${displayTime(open)}–${displayTime(close)}`).join(', '),
        billableMinutes: elapsed / MILLISECONDS_PER_MINUTE,
        billableHours: hours,
        rate: policy.hourlyRate,
        subtotal: (hours * hourlyRate) / CENTAVOS_PER_PESO,
        dailyCharge: hasDailyCharge ? policy.dailyRate : 0,
      })
    }
  }

  const hourlySubtotal = totalBillableHours * hourlyRate
  const dailySubtotal = billableDays * dailyRate
  const rawAmount = hourlySubtotal + dailySubtotal
  const amount = Math.min(rawAmount, centavos(policy.maximumPenalty))
  // Legacy columns describe one component. The breakdown records both.
  const basis = billableDays > 0 ? 'Daily' : 'Hourly'
  return {
    amount: amount / CENTAVOS_PER_PESO,
    rawAmount: rawAmount / CENTAVOS_PER_PESO,
    units: basis === 'Daily' ? billableDays : totalBillableHours,
    rate: basis === 'Daily' ? policy.dailyRate : policy.hourlyRate,
    basis,
    capApplied: rawAmount > amount,
    capAdjustment: (rawAmount - amount) / CENTAVOS_PER_PESO,
    totalBillableHours,
    billableDays,
    hourlySubtotal: hourlySubtotal / CENTAVOS_PER_PESO,
    dailySubtotal: dailySubtotal / CENTAVOS_PER_PESO,
    hourlyByDate,
  }
}

export type FinePolicyVersion = { effectiveFrom: Date; policy: FinePolicy }

/** Versions are newest first. The rule in force on the due date applies to the whole fine. */
export function selectFinePolicy(versions: FinePolicyVersion[], dueAt: Date): FinePolicy {
  return (versions.find((version) => version.effectiveFrom <= dueAt) ?? versions.at(-1))?.policy ?? DEFAULT_POLICY
}

/** `from` is the earliest due date in the batch. Use `policyFor(dueAt)` for each loan. */
export async function loadFineContext(executor: Pool | PoolConnection, from: Date, to: Date) {
  const [policies] = await executor.execute<RowDataPacket[]>(
    `SELECT fine_policy_id,hourly_rate,daily_rate,maximum_penalty,
      effective_from AT TIME ZONE 'Asia/Manila' AS effective_from FROM fine_policy_versions
      WHERE is_active=1 ORDER BY effective_from DESC,fine_policy_id DESC`, [],
  )
  const versions: FinePolicyVersion[] = policies.map((row) => ({
    effectiveFrom: new Date(localTimestamp(row.effective_from)),
    policy: {
      hourlyRate: Number(row.hourly_rate), dailyRate: Number(row.daily_rate), maximumPenalty: Number(row.maximum_penalty),
      ...(row.fine_policy_id == null ? {} : { versionId: Number(row.fine_policy_id) }),
    },
  }))
  const [schedule] = await executor.execute<RowDataPacket[]>('SELECT day_of_week,is_open,opens_at,closes_at FROM library_operating_schedule')
  const openDays = schedule.length ? new Set(schedule.filter((row) => Boolean(row.is_open)).map((row) => Number(row.day_of_week))) : DEFAULT_OPEN_DAYS
  const opensAt = new Map(schedule.filter((row) => row.opens_at != null).map((row) => [Number(row.day_of_week), String(row.opens_at)]))
  const closesAt = new Map(schedule.filter((row) => row.closes_at != null).map((row) => [Number(row.day_of_week), String(row.closes_at)]))
  const [closures] = await executor.execute<RowDataPacket[]>(
    "SELECT to_char(closed_date,'YYYY-MM-DD') AS closed_date, reason FROM library_closed_days WHERE closed_date BETWEEN ?::date AND ?::date",
    [manilaDate(from), manilaDate(to)],
  )
  const closedDates = new Set<string>()
  const partialClosures = new Map<string, { startsAt: string; endsAt: string }>()
  for (const row of closures) {
    const date = String(row.closed_date)
    const { startsAt, endsAt } = decodeClosureReason(String(row.reason ?? ''))
    if (startsAt && endsAt) partialClosures.set(date, { startsAt, endsAt })
    else closedDates.add(date)
  }
  return { policyFor: (dueAt: Date) => selectFinePolicy(versions, dueAt), calendar: { openDays, opensAt, closesAt, closedDates, partialClosures } }
}
