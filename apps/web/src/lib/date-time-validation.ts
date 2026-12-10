/**
 * Shared real-time validation helpers for date, time, and datetime-local inputs.
 * Mirrors backend validation rules (Asia/Manila calendar dates, HH:MM 24h clocks).
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const CLOCK_24 = /^([01]\d|2[0-3]):([0-5]\d)$/

export function todayManilaIsoDate(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(now)
}

export function isValidCalendarDate(value: string): boolean {
  const trimmed = value.trim()
  const match = ISO_DATE.exec(trimmed)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

export function parseClockMinutes(value: string | null | undefined): number | null {
  if (!value) return null
  const match = CLOCK_24.exec(value.trim())
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

/** Validates an opening/closing HH:MM time pair in real time. */
export function validateTimeRange(
  opensAt: string | null | undefined,
  closesAt: string | null | undefined,
  options: {
    label?: string
    allowBothBlank?: boolean
    minDurationMinutes?: number
  } = {},
): string | null {
  const label = options.label ?? 'Schedule'
  const start = opensAt?.trim() ?? ''
  const end = closesAt?.trim() ?? ''
  if (!start && !end) {
    return options.allowBothBlank ? null : `Enter both ${label.toLowerCase()} opening and closing times.`
  }
  if (!start || !end) {
    return options.allowBothBlank
      ? `Enter both ${label.toLowerCase()} start and end times, or leave both blank.`
      : `Enter both ${label.toLowerCase()} opening and closing times.`
  }
  const startMin = parseClockMinutes(start)
  const endMin = parseClockMinutes(end)
  if (startMin === null || endMin === null) {
    return `${label} times must be valid clock times.`
  }
  if (endMin <= startMin) {
    return `${label} closing time must be after opening time (same day).`
  }
  if (options.minDurationMinutes && endMin - startMin <= options.minDurationMinutes) {
    return `${label} duration must be longer than ${options.minDurationMinutes} minutes.`
  }
  return null
}

/** Validates a YYYY-MM-DD start/end date range in real time. */
export function validateDateRange(
  from: string | null | undefined,
  to: string | null | undefined,
  options: {
    fromLabel?: string
    toLabel?: string
    minDate?: string
    maxDate?: string
  } = {},
): string | null {
  const fromLabel = options.fromLabel ?? 'Start date'
  const toLabel = options.toLabel ?? 'End date'
  const start = from?.trim() ?? ''
  const end = to?.trim() ?? ''

  if (start && !isValidCalendarDate(start)) return `${fromLabel} must be a valid calendar date.`
  if (end && !isValidCalendarDate(end)) return `${toLabel} must be a valid calendar date.`
  if (start && options.minDate && start < options.minDate) {
    return `${fromLabel} cannot be earlier than ${options.minDate}.`
  }
  if (start && options.maxDate && start > options.maxDate) {
    return `${fromLabel} cannot be in the future.`
  }
  if (end && options.maxDate && end > options.maxDate) {
    return `${toLabel} cannot be in the future.`
  }
  if (start && end && end < start) {
    return `${toLabel} must be on or after ${fromLabel.toLowerCase()}.`
  }
  return null
}

/** Validates a datetime-local (YYYY-MM-DDTHH:MM) start/end pair in real time. */
export function validateDateTimeRange(
  startsAt: string | null | undefined,
  endsAt: string | null | undefined,
  label = 'Schedule',
): string | null {
  const start = startsAt?.trim() ?? ''
  const end = endsAt?.trim() ?? ''
  if (!start || !end) return null
  const startMs = Date.parse(`${start}:00+08:00`)
  const endMs = Date.parse(`${end}:00+08:00`)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return `Choose a valid ${label.toLowerCase()} opening and closing date and time.`
  }
  if (endMs <= startMs) {
    return `${label} closing date and time must be after opening date and time.`
  }
  return null
}

/** Returns true if two half-open [start, end) intervals overlap. */
export function intervalsOverlap(
  aStartMs: number,
  aEndMs: number,
  bStartMs: number,
  bEndMs: number,
): boolean {
  if (!Number.isFinite(aStartMs) || !Number.isFinite(aEndMs) || !Number.isFinite(bStartMs) || !Number.isFinite(bEndMs)) {
    return false
  }
  return aStartMs < bEndMs && bStartMs < aEndMs
}
