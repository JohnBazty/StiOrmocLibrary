const MANILA_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  month: '2-digit',
  day: '2-digit',
  year: '2-digit',
})

const MANILA_TIME = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
})

/** Formats an ISO/Date string as consistent mm/dd/yy in Asia/Manila time. */
export function formatMmDdYy(value: string | Date | null | undefined, fallback = '—'): string {
  if (!value) return fallback
  const parsed = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(parsed.getTime())) return typeof value === 'string' ? value : fallback
  return MANILA_PARTS.format(parsed)
}

/** Formats an ISO/Date string as mm/dd/yy, h:mm AM/PM in Asia/Manila time. */
export function formatMmDdYyTime(value: string | Date | null | undefined, fallback = '—'): string {
  if (!value) return fallback
  const parsed = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(parsed.getTime())) return typeof value === 'string' ? value : fallback
  return `${MANILA_PARTS.format(parsed)}, ${MANILA_TIME.format(parsed)}`
}
