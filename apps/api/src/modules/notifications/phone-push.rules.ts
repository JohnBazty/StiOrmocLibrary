/** Category codes the phone app maps to its own text. 'updates' is a reminders batch that mixes codes (D-05). */
export const PHONE_PUSH_CODES = ['announcement', 'reservation_ready', 'due_soon', 'overdue', 'fine', 'clearance', 'print_ready', 'updates'] as const

/** Only notifications released within this window can still push, so a long outage never floods a phone. */
export const PHONE_PUSH_LOOKBACK_HOURS = 24

const MAX_COUNT = 999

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

/** Category of notification row `n`, or NULL when the row never pushes. Plan 10-06 adds the other six codes. */
export const PHONE_PUSH_CATEGORY_SQL = `CASE WHEN n.trigger_type='Announcement' THEN 'announcement' END`
