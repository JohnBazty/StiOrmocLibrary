import { calendarDayLabel } from '../../components/CalendarDateButton'

export type ScheduleDatesPayload = {
  available: boolean
  dates: string[]
  semesterEnd?: string | null
  windowDays?: number
  windowStart?: string | null
  windowEnd?: string | null
  includesToday?: boolean
  guidance?: string | null
}

export type ResolvedScheduleWindow = {
  allowedDates: string[]
  windowStart: string
  windowEnd: string
  includesToday: boolean
  guidance: string
}

export function manilaToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function addManilaCalendarDays(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0))
  return dt.toISOString().slice(0, 10)
}

/**
 * Enforces the approved 7-calendar-day reservation window (today + 6 days, Asia/Manila)
 * while preserving library closures, operating schedules, and backend bounds.
 */
export function resolveAllowedScheduleDates(
  payload: ScheduleDatesPayload,
  now = new Date(),
): ResolvedScheduleWindow {
  const today = manilaToday(now)
  const windowStart = payload.windowStart && /^\d{4}-\d{2}-\d{2}$/.test(payload.windowStart)
    ? payload.windowStart
    : today
  const sevenDayEnd = addManilaCalendarDays(windowStart, 6)
  const rawWindowEnd = payload.windowEnd && /^\d{4}-\d{2}-\d{2}$/.test(payload.windowEnd)
    ? payload.windowEnd
    : sevenDayEnd
  const effectiveEnd = rawWindowEnd < sevenDayEnd ? rawWindowEnd : sevenDayEnd
  const semesterBoundedEnd =
    payload.semesterEnd && /^\d{4}-\d{2}-\d{2}$/.test(payload.semesterEnd) && payload.semesterEnd < effectiveEnd
      ? payload.semesterEnd
      : effectiveEnd

  const seen = new Set<string>()
  const allowedDates = (payload.dates ?? [])
    .filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= windowStart && date <= semesterBoundedEnd)
    .filter(date => {
      if (seen.has(date)) return false
      seen.add(date)
      return true
    })
    .sort()

  const startLabel = calendarDayLabel(windowStart).replace(/^\w+, /, '')
  const endLabel = calendarDayLabel(semesterBoundedEnd).replace(/^\w+, /, '')
  const guidance =
    payload.guidance?.trim() ||
    `Open library days from ${startLabel} through ${endLabel} (7 calendar days including today). Closed dates cannot be selected.`

  return {
    allowedDates,
    windowStart,
    windowEnd: semesterBoundedEnd,
    includesToday: payload.includesToday ?? true,
    guidance,
  }
}
