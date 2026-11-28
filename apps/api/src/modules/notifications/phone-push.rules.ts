/** Category codes the phone app maps to its own text. 'updates' is a reminders batch that mixes codes (D-05). */
export const PHONE_PUSH_CODES = ['announcement', 'reservation_ready', 'due_soon', 'overdue', 'fine', 'clearance', 'print_ready', 'updates'] as const

/** Only notifications released within this window can still push, so a long outage never floods a phone. */
export const PHONE_PUSH_LOOKBACK_HOURS = 24

const MAX_COUNT = 999

/** One run claims at most this many phones, sends with this many requests in flight, and stops starting sends after the budget (Vercel allows 60 s). About 700 phones drain in four runs. */
export const PHONE_PUSH_DEVICE_CAP = 200
export const PHONE_PUSH_CONCURRENCY = 8
export const PHONE_PUSH_BUDGET_MS = 30_000

// Quiet hours (D-04): 21:00 to 07:00 Philippine time. Manila is UTC+8 all year, so no date library is needed.
const MANILA_OFFSET_HOURS = 8
export const QUIET_FROM_HOUR = 21
export const QUIET_UNTIL_HOUR = 7
export const manilaHour = (now: Date) => (now.getUTCHours() + MANILA_OFFSET_HOURS) % 24
export const isQuietHour = (now: Date) => manilaHour(now) >= QUIET_FROM_HOUR || manilaHour(now) < QUIET_UNTIL_HOUR

// shortcut: shape guess from the FCM id format, loosen after a real FID is seen (RESEARCH A5).
export const validPhonePushId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_:-]{8,512}$/.test(value)

export type PushGroup = { type: string; count: number }

/**
 * One phone gets at most two pushes per run (D-29): announcements together, everything else together.
 * The reminders group carries the shared code, or 'updates' when the codes differ (D-05).
 */
export function groupForSend(categories: string[]): PushGroup[] {
  const announcements = categories.filter(code => code === 'announcement').length
  const reminders = categories.filter(code => code !== 'announcement')
  const groups: PushGroup[] = []
  if (reminders.length) groups.push({ type: new Set(reminders).size === 1 ? reminders[0] : 'updates', count: Math.min(reminders.length, MAX_COUNT) })
  if (announcements) groups.push({ type: 'announcement', count: Math.min(announcements, MAX_COUNT) })
  return groups
}

/**
 * Category of notification row `n`, or NULL when the row never pushes (D-01). Values are the ones origin/main writes.
 * Dedupe patterns are anchored at the start, so the staff copies (`staff:` prefix) never match.
 * No question mark may appear here: the SQL layer reads every one as a placeholder.
 */
export const PHONE_PUSH_CATEGORY_SQL = `CASE
 WHEN n.trigger_type='Announcement' THEN 'announcement'
 WHEN n.trigger_type='Reservation Arrival' AND n.source_type='Reservation' AND n.dedupe_key ~ '^book-request:[0-9]+:ready_for_pickup(:copy:[0-9]+){0,1}$' THEN 'reservation_ready'
 WHEN n.trigger_type='Due Date' AND (n.dedupe_key ILIKE 'loan:%:due-12h' OR n.dedupe_key ILIKE 'loan:%:due-1h') THEN 'due_soon'
 WHEN n.trigger_type='Overdue Penalty' AND n.delivered_at IS NOT NULL THEN 'overdue'
 WHEN n.trigger_type='Fine' AND n.source_type='Fine' AND EXISTS (SELECT 1 FROM conduct_incidents i
   WHERE n.dedupe_key='conduct:'||i.incident_id||':recorded' AND i.user_id=n.user_id AND i.fine_id IS NOT NULL AND i.voided_at IS NULL) THEN 'fine'
 WHEN n.trigger_type='Clearance' AND n.source_type='Clearance Override'
   AND (n.dedupe_key ILIKE 'clearance-override:%:granted' OR n.dedupe_key ILIKE 'clearance-override:%:revoked') THEN 'clearance'
 WHEN n.trigger_type='Printing Update' AND n.dedupe_key ILIKE 'print:%:ready-for-pickup' THEN 'print_ready'
END`
