import type { NextFunction, Request, Response } from 'express'
import type { Pool, RowDataPacket } from '../../config/db.js'
import { db } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import type { AuthenticatedJwtUser } from '../auth/jwt-auth.middleware.ts'
import { enrollmentEnabled } from '../enrollment/enrollment-policy.ts'
import { FcmTokenError, fcmConfiguration, fcmSend } from './fcm-sender.ts'
import { groupForSend, isQuietHour, PHONE_PUSH_BUDGET_MS, PHONE_PUSH_CATEGORY_SQL, PHONE_PUSH_CONCURRENCY, PHONE_PUSH_DEVICE_CAP, PHONE_PUSH_LOOKBACK_HOURS, validPhonePushId } from './phone-push.rules.ts'

/** Off unless the env switch says 'true', so the server part can be deployed before anyone turns it on (D-25). */
export const mobilePushEnabled = () => process.env.MOBILE_PUSH_ENABLED === 'true'

/** A delivery counts as an attempt when it is claimed, so a run that dies after claiming cannot retry it forever. */
const MAX_ATTEMPTS = 5

const NOT_CONFIGURED = { sent: 0, retired: 0, failed: 0, held: 0, configured: false }

// A phone is live only while its account, user and the exact sign-in session that registered it are. Shared by
// ENQUEUE and CLAIM so both judge a phone the same way. No idle-time clause (RESEARCH Pitfall 1). Each ? is "now".
// D-32: the same rule as semesterAccessEnded (enrollment-policy.ts) so a Student or Faculty whose semester ended gets nothing, even while Active.
// It is only applied while enrollment is on (bind() strips it otherwise), exactly like semesterAccessEnded returns false when it is off.
const SEMESTER_LIVE_SQL = ` AND NOT (a.role IN ('Student','Faculty') AND COALESCE((SELECT s.ended_at IS NOT NULL OR s.scheduled_end_at<=?::timestamptz
  FROM enrollment_semester_members m JOIN enrollment_semesters s USING(semester_id) WHERE m.account_id=a.account_id ORDER BY s.started_at DESC LIMIT 1),FALSE))`
const LIVE_DEVICE_SQL = `
 JOIN accounts a ON a.account_id=d.account_id AND a.account_status='Active' AND a.auth_version=d.auth_version${SEMESTER_LIVE_SQL}
 JOIN users u ON u.user_id=a.user_id AND u.account_status='Active'
 JOIN library_login_sessions s ON s.session_id=d.session_id AND s.account_id=d.account_id AND s.revoked_at IS NULL AND (s.remembered_until IS NULL OR s.remembered_until>?::timestamptz)`
// The notification must belong to the phone's user and still be visible; announcements must still be published.
const NOTICE_VISIBLE_SQL = `n.deleted_at IS NULL AND (n.expires_at IS NULL OR n.expires_at>?::timestamptz)`
const LIVE_NOTICE_SQL = `n.user_id=u.user_id AND ${NOTICE_VISIBLE_SQL}`
const ANNOUNCEMENT_JOIN_SQL = `
 LEFT JOIN announcements an ON n.source_type='Announcement' AND an.announcement_id=n.source_id AND an.announcement_status='Published' AND an.archived_at IS NULL AND (an.expires_at IS NULL OR an.expires_at>?::timestamptz)`
const ANNOUNCEMENT_OK_SQL = `(n.source_type IS DISTINCT FROM 'Announcement' OR an.announcement_id IS NOT NULL)`
// notification_timestamp is the creation time and delivered_at the release time; D-06 compares creation (SRV-07).
const CREATED_AFTER_REGISTRATION_SQL = `n.notification_timestamp>=d.registered_at`

// Every placeholder in the statements below is "now", so fill them all with it. The semester rule is dropped while enrollment is off.
const bind = (sql: string, now: Date): [string, Date[]] => {
  const text = enrollmentEnabled() ? sql : sql.replaceAll(SEMESTER_LIVE_SQL, '')
  return [text, Array<Date>(text.split('?').length - 1).fill(now)]
}

const ENQUEUE_SQL = `INSERT INTO phone_push_deliveries(device_id,notification_id,category,next_attempt_at)
 SELECT d.device_id,n.notification_id,cat.category,?::timestamptz
 FROM phone_push_devices d ${LIVE_DEVICE_SQL}
 JOIN notifications n ON ${LIVE_NOTICE_SQL} AND n.delivered_at IS NOT NULL AND ${CREATED_AFTER_REGISTRATION_SQL}
  AND n.delivered_at>?::timestamptz-INTERVAL '${PHONE_PUSH_LOOKBACK_HOURS} hours' ${ANNOUNCEMENT_JOIN_SQL}
 CROSS JOIN LATERAL (SELECT ${PHONE_PUSH_CATEGORY_SQL} AS category) cat
 WHERE d.active AND cat.category IS NOT NULL AND ${ANNOUNCEMENT_OK_SQL}
 ON CONFLICT DO NOTHING`

// Pending rows that can go out now: live phone, still-visible notice, due time reached. Shared by the held count and the claim.
const DUE_FROM_SQL = `FROM phone_push_deliveries p JOIN phone_push_devices d ON d.device_id=p.device_id AND d.active ${LIVE_DEVICE_SQL}
 JOIN notifications n ON n.notification_id=p.notification_id AND ${LIVE_NOTICE_SQL} ${ANNOUNCEMENT_JOIN_SQL}
 WHERE p.state='Pending' AND p.next_attempt_at<=?::timestamptz AND ${CREATED_AFTER_REGISTRATION_SQL} AND ${ANNOUNCEMENT_OK_SQL}`
const HELD_SQL = `SELECT COUNT(*) AS held ${DUE_FROM_SQL}`
// Lock at most PHONE_PUSH_DEVICE_CAP phones that have something due (SKIP LOCKED so an overlapping run takes others), then their due rows.
const CLAIM_SQL = `WITH picked AS (
  SELECT d.device_id FROM phone_push_devices d ${LIVE_DEVICE_SQL}
  WHERE d.active AND EXISTS (SELECT 1 FROM phone_push_deliveries p JOIN notifications n ON n.notification_id=p.notification_id AND ${LIVE_NOTICE_SQL} ${ANNOUNCEMENT_JOIN_SQL}
    WHERE p.device_id=d.device_id AND p.state='Pending' AND p.next_attempt_at<=?::timestamptz AND ${CREATED_AFTER_REGISTRATION_SQL} AND ${ANNOUNCEMENT_OK_SQL})
  ORDER BY d.device_id LIMIT ${PHONE_PUSH_DEVICE_CAP} FOR UPDATE OF d SKIP LOCKED)
 SELECT p.delivery_id,p.category,d.device_id,d.fcm_id ${DUE_FROM_SQL} AND d.device_id IN (SELECT device_id FROM picked)
 ORDER BY p.next_attempt_at,p.delivery_id FOR UPDATE OF p SKIP LOCKED`
// A held push whose notice was deleted, expired or unpublished before the phone woke up is dropped, not sent late (D-04).
const DROP_STALE_SQL = `UPDATE phone_push_deliveries p SET state='Dropped' WHERE p.state='Pending' AND NOT EXISTS (
  SELECT 1 FROM notifications n ${ANNOUNCEMENT_JOIN_SQL} WHERE n.notification_id=p.notification_id AND ${NOTICE_VISIBLE_SQL} AND ${ANNOUNCEMENT_OK_SQL})`

// Lazy D-16: nothing hooks the session-end paths. A phone whose session, account or user stopped being live is switched off
// here, and every Pending push for an inactive phone (dead, retired or replaced) is dropped so it can never be claimed.
const SWEEP_DEVICES_SQL = `UPDATE phone_push_devices SET active=FALSE,updated_at=NOW()
 WHERE active AND device_id NOT IN (SELECT d.device_id FROM phone_push_devices d ${LIVE_DEVICE_SQL})`
// A row claimed MAX_ATTEMPTS times with no recorded result belongs to runs that crashed mid-send: stop retrying it.
const FAIL_EXHAUSTED_SQL = `UPDATE phone_push_deliveries SET state='Failed' WHERE state='Pending' AND attempts>=${MAX_ATTEMPTS} AND next_attempt_at<=?::timestamptz`
const DROP_INACTIVE_PENDING_SQL = `UPDATE phone_push_deliveries SET state='Dropped'
 WHERE state='Pending' AND device_id IN (SELECT device_id FROM phone_push_devices WHERE NOT active)`

type Send = (id: string, payload: { type: string; count: number }) => Promise<{ code: number; reason?: string; tokenFailed?: true }>

// Only these FCM reasons prove a phone is gone. A bare 404 (wrong project id) must never retire anyone (T-10-12).
const DEAD_PHONE_REASONS = new Set(['UNREGISTERED', 'SENDER_ID_MISMATCH'])

function assertAvailable() {
  if (!mobilePushEnabled()) throw new HttpError(404, 'PHONE_PUSH_DISABLED', 'Phone notifications are not available yet.')
  if (!fcmConfiguration()) throw new HttpError(503, 'PUSH_UNAVAILABLE', 'Phone notifications are not configured yet.')
}

export function createPhonePush(database: Pool = db, send: Send = fcmSend.send) {
  return {
    /** Whether the phone can ask for notifications at all (D-13, D-15). */
    async status() {
      assertAvailable()
      return { available: true }
    },

    /** Turn this account's phone off. Idempotent; only ever touches the caller's own account (T-10-18). */
    async unregister(identity: AuthenticatedJwtUser) {
      assertAvailable()
      await database.execute('UPDATE phone_push_devices SET active=FALSE,updated_at=NOW() WHERE account_id=? AND active', [identity.accountId])
      await database.execute(`DELETE FROM phone_push_deliveries WHERE state='Pending' AND device_id IN (SELECT device_id FROM phone_push_devices WHERE account_id=?)`, [identity.accountId])
      return { registered: false }
    },

    async register(identity: AuthenticatedJwtUser, input: Record<string, unknown>) {
      assertAvailable()
      // D-33: only Students and Faculty have a phone to register; the other roles reach this route through the shared mount.
      if (identity.role !== 'Student' && identity.role !== 'Faculty') throw new HttpError(403, 'PHONE_PUSH_ROLE_NOT_ALLOWED', 'Phone notifications are for Students and Faculty.')
      if (!identity.sessionId) throw new HttpError(409, 'PHONE_PUSH_SESSION_REQUIRED', 'Sign in again to turn on phone notifications.')
      if (!validPhonePushId(input.id)) throw new HttpError(422, 'PHONE_PUSH_ID_INVALID', 'This phone could not be registered for notifications.')
      const [owner] = await database.execute<RowDataPacket[]>(`SELECT user_id FROM accounts WHERE account_id=? AND account_status='Active' AND user_id IS NOT NULL`, [identity.accountId])
      if (!owner[0]) throw new HttpError(403, 'PUSH_ACCOUNT_UNAVAILABLE', 'Sign in with an active library account.')
      // A second register for the same account can win the one-active-phone index first (23505); the retry then replaces it cleanly.
      for (let attempt = 0; ; attempt++) {
        const q = await database.getConnection()
        try {
          await q.beginTransaction()
          const [existing] = await q.execute<RowDataPacket[]>('SELECT device_id,account_id FROM phone_push_devices WHERE fcm_id=? FOR UPDATE', [input.id])
          // One active phone per account: this one replaces any other (D-17).
          await q.execute('UPDATE phone_push_devices SET active=FALSE,updated_at=NOW() WHERE account_id=? AND active AND fcm_id<>?', [identity.accountId, input.id])
          // An id that moves to another account never delivers the old account's pending pushes.
          if (existing[0] && Number(existing[0].account_id) !== identity.accountId) await q.execute(`DELETE FROM phone_push_deliveries WHERE device_id=? AND state='Pending'`, [existing[0].device_id])
          await q.execute(`INSERT INTO phone_push_devices(account_id,fcm_id,session_id,auth_version) VALUES (?,?,?,?)
            ON CONFLICT(fcm_id) DO UPDATE SET account_id=EXCLUDED.account_id,session_id=EXCLUDED.session_id,auth_version=EXCLUDED.auth_version,
            registered_at=CASE WHEN phone_push_devices.account_id<>EXCLUDED.account_id OR NOT phone_push_devices.active THEN NOW() ELSE phone_push_devices.registered_at END,
            active=TRUE,last_seen_at=NOW(),updated_at=NOW()`, [identity.accountId, input.id, identity.sessionId, identity.authVersion])
          await q.commit()
          break
        } catch (error) {
          await q.rollback()
          if (attempt === 0 && (error as { code?: string }).code === '23505') continue
          throw error
        } finally { q.release() }
      }
      return { registered: true }
    },

    /** Counts only: no id, token or message text is returned or logged. `elapsed` is injectable so tests can pass the time budget. */
    async deliver(now = new Date(), elapsed: () => number = runClock()) {
      if (!mobilePushEnabled() || !fcmConfiguration()) return { ...NOT_CONFIGURED }
      await database.execute(...bind(SWEEP_DEVICES_SQL, now))
      await database.execute(DROP_INACTIVE_PENDING_SQL)
      await database.execute(FAIL_EXHAUSTED_SQL, [now])
      await database.execute(...bind(ENQUEUE_SQL, now))
      // Quiet hours (D-04): rows stay queued, nothing is claimed or sent; the first run from 07:00 Manila sends them.
      if (isQuietHour(now)) {
        const [held] = await database.execute<RowDataPacket[]>(...bind(HELD_SQL, now))
        return { sent: 0, retired: 0, failed: 0, held: Number(held[0]?.held ?? 0), configured: true }
      }
      await database.execute(...bind(DROP_STALE_SQL, now))
      const q = await database.getConnection()
      let claimed: RowDataPacket[] = []
      try {
        await q.beginTransaction()
        ;[claimed] = await q.execute<RowDataPacket[]>(...bind(CLAIM_SQL, now))
        // Push the retry time out so a second runner cannot send these while this one is in flight, and count the attempt now.
        if (claimed.length) await q.execute(`UPDATE phone_push_deliveries SET attempts=attempts+1,next_attempt_at=?::timestamptz+INTERVAL '2 minutes' WHERE delivery_id=ANY(?::bigint[])`, [now, claimed.map(row => Number(row.delivery_id))])
        await q.commit()
      } catch (error) { await q.rollback(); throw error } finally { q.release() }

      // At most two pushes per phone per run (D-29): announcements apart from everything else.
      const byDevice = new Map<number, RowDataPacket[]>()
      for (const row of claimed) byDevice.set(Number(row.device_id), [...(byDevice.get(Number(row.device_id)) ?? []), row])
      const parts = [...byDevice.values()].flatMap(rows => [rows.filter(row => row.category !== 'announcement'), rows.filter(row => row.category === 'announcement')]).filter(part => part.length)
      let sent = 0, failed = 0, retired = 0
      let tokenBroken = false // once Google refuses the token exchange the rest of the run fails the same way: stop asking
      const sendPart = async (part: RowDataPacket[]) => {
        const [group] = groupForSend(part.map(row => String(row.category)))
        let code = 503, reason: string | undefined
        if (!tokenBroken) {
          try {
            const result = await send(String(part[0].fcm_id), group)
            ;({ code, reason } = result)
            if (result.tokenFailed) tokenBroken = true
          } catch (error) { if (error instanceof FcmTokenError) tokenBroken = true /* retried; transport errors are never stored or logged */ }
        }
        const ids = part.map(row => Number(row.delivery_id))
        if (code >= 200 && code < 300) {
          sent++
          await database.execute(`UPDATE phone_push_deliveries SET state='Accepted',accepted_at=?::timestamptz WHERE delivery_id=ANY(?::bigint[]) AND state='Pending'`, [now, ids])
        } else if (reason && DEAD_PHONE_REASONS.has(reason)) {
          retired++
          await database.execute('UPDATE phone_push_devices SET active=FALSE,updated_at=NOW() WHERE device_id=?', [Number(part[0].device_id)])
          await database.execute(`UPDATE phone_push_deliveries SET state='Retired' WHERE delivery_id=ANY(?::bigint[]) AND state='Pending'`, [ids])
        } else if (code === 400) {
          // A request FCM rejects as malformed will not improve on retry, and says nothing about the phone: no retire (T-10-12).
          failed++
          await database.execute(`UPDATE phone_push_deliveries SET state='Failed' WHERE delivery_id=ANY(?::bigint[]) AND state='Pending'`, [ids])
        } else {
          failed++
          await database.execute(`UPDATE phone_push_deliveries SET state=CASE WHEN attempts>=${MAX_ATTEMPTS} THEN 'Failed' ELSE 'Pending' END,
            next_attempt_at=?::timestamptz+INTERVAL '5 minutes'*power(2,LEAST(attempts-1,5)) WHERE delivery_id=ANY(?::bigint[]) AND state='Pending'`, [now, ids])
        }
      }
      // A small worker pool: PHONE_PUSH_CONCURRENCY sends in flight, and no new send once the budget is spent.
      const queue = [...parts]
      const worker = async () => {
        for (let part = queue.shift(); part; part = queue.shift()) {
          if (elapsed() > PHONE_PUSH_BUDGET_MS) { queue.unshift(part); return }
          await sendPart(part)
        }
      }
      await Promise.all(Array.from({ length: Math.min(PHONE_PUSH_CONCURRENCY, queue.length) }, worker))
      // Never started: the attempt is handed back and the row is due again right now, so the next run does not wait out the 2-minute claim bump.
      const unsent = queue.flat().map(row => Number(row.delivery_id))
      if (unsent.length) await database.execute(`UPDATE phone_push_deliveries SET attempts=attempts-1,next_attempt_at=?::timestamptz WHERE delivery_id=ANY(?::bigint[]) AND state='Pending'`, [now, unsent])
      return { sent, retired, failed, held: 0, configured: true }
    },
  }
}

const runClock = () => { const start = Date.now(); return () => Date.now() - start }

export function phonePushHandlers(service = createPhonePush()) {
  const reply = (response: Response, next: NextFunction, work: Promise<unknown>) =>
    void work.then(data => response.set('Cache-Control', 'private, no-store').json({ success: true, data })).catch(next)
  return {
    status(_request: Request, response: Response, next: NextFunction) { reply(response, next, service.status()) },
    unregister(_request: Request, response: Response, next: NextFunction) { reply(response, next, service.unregister(response.locals.authenticatedUser as AuthenticatedJwtUser)) },
    register(request: Request, response: Response, next: NextFunction) {
      reply(response, next, service.register(response.locals.authenticatedUser as AuthenticatedJwtUser, (request.body ?? {}) as Record<string, unknown>))
    },
  }
}
