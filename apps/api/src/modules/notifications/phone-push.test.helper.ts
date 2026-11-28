import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach } from 'node:test'
import type { PGlite } from '@electric-sql/pglite'
import type { FcmTransport } from './fcm-sender.ts'
import { createNoticeTestDatabase } from './user-notices.test.helper.ts'

const MIGRATION = readFileSync(new URL('../../../../../database/supabase/089_phone_push.sql', import.meta.url), 'utf8')

// Minimal stand-ins for the live tables phone push reads. Column types mirror 029, 032 and 001_from_baseline.
const DDL = `
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  -- Supabase grants new public tables to these roles by default; without this a missing REVOKE would go unnoticed.
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
  CREATE TABLE users (user_id BIGSERIAL PRIMARY KEY, account_status TEXT NOT NULL DEFAULT 'Active');
  CREATE TABLE accounts (
    account_id BIGSERIAL PRIMARY KEY, user_id BIGINT, school_id TEXT NOT NULL, role TEXT NOT NULL,
    account_status TEXT NOT NULL DEFAULT 'Active', auth_version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE library_login_sessions (
    session_id uuid PRIMARY KEY, account_id bigint NOT NULL REFERENCES accounts(account_id),
    auth_version integer NOT NULL, last_activity_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz, remembered_until timestamptz
  );
  CREATE TABLE announcements (
    announcement_id BIGSERIAL PRIMARY KEY, announcement_status TEXT NOT NULL DEFAULT 'Draft',
    published_at TIMESTAMP, archived_at TIMESTAMP, expires_at TIMESTAMP
  );
  ALTER TABLE notifications ADD COLUMN deleted_at TIMESTAMP;
`

export async function createPhonePushTestDatabase({ applyTwice = false } = {}) {
  const { pg, pool } = await createNoticeTestDatabase(DDL)
  await pg.exec(MIGRATION)
  if (applyTwice) await pg.exec(MIGRATION)
  return { pg, pool }
}

let counter = 0

/** A synthetic active account with a live sign-in session. School ids are TEST0001 and up, never real. */
export async function seedPhoneUser(pg: PGlite, { role = 'Student' } = {}) {
  counter += 1
  const schoolId = `TEST${String(counter).padStart(4, '0')}`
  const user = await pg.query<{ user_id: number }>('INSERT INTO users DEFAULT VALUES RETURNING user_id')
  const userId = Number(user.rows[0].user_id)
  const account = await pg.query<{ account_id: number }>('INSERT INTO accounts(user_id,school_id,role) VALUES ($1,$2,$3) RETURNING account_id', [userId, schoolId, role])
  const accountId = Number(account.rows[0].account_id)
  const session = await pg.query<{ session_id: string }>('INSERT INTO library_login_sessions(session_id,account_id,auth_version) VALUES (gen_random_uuid(),$1,1) RETURNING session_id', [accountId])
  return { accountId, userId, sessionId: session.rows[0].session_id, authVersion: 1, schoolId, role }
}

export type NoticeFields = { userId: number; triggerType?: string; sourceType?: string | null; sourceId?: number | null; notificationTimestamp?: string; deliveredAt?: string | null }

/** Both timestamps can be set apart: created (notification_timestamp) and released (delivered_at). Strings are SQL timestamp expressions or literals. */
export async function insertNotice(pg: PGlite, f: NoticeFields) {
  const r = await pg.query<{ notification_id: number }>(
    `INSERT INTO notifications(user_id,message_title,message_body,trigger_type,source_type,source_id,notification_timestamp,delivered_at)
     VALUES ($1,'Test notice','Test body',$2,$3,$4,COALESCE($5::timestamp,CURRENT_TIMESTAMP),$6::timestamp) RETURNING notification_id`,
    [f.userId, f.triggerType ?? 'Announcement', f.sourceType ?? null, f.sourceId ?? null, f.notificationTimestamp ?? null, f.deliveredAt ?? null])
  return Number(r.rows[0].notification_id)
}

export type PhoneUser = Awaited<ReturnType<typeof seedPhoneUser>>

/** The identity the auth middleware would put on the request for this user's sign-in session. */
export const identityOf = (u: PhoneUser) => ({ id: u.accountId, accountId: u.accountId, schoolId: u.schoolId, role: u.role as 'Student', authVersion: u.authVersion, sessionId: u.sessionId })

/** A second sign-in session for the same account (a second phone, or the web). */
export async function seedSession(pg: PGlite, u: PhoneUser) {
  const r = await pg.query<{ session_id: string }>('INSERT INTO library_login_sessions(session_id,account_id,auth_version) VALUES (gen_random_uuid(),$1,$2) RETURNING session_id', [u.accountId, u.authVersion])
  return { ...u, sessionId: r.rows[0].session_id }
}
export const revokeSession = (pg: PGlite, sessionId: string) => pg.query('UPDATE library_login_sessions SET revoked_at=now() WHERE session_id=$1', [sessionId])
export const bumpAuthVersion = (pg: PGlite, accountId: number) => pg.query('UPDATE accounts SET auth_version=auth_version+1 WHERE account_id=$1', [accountId])
export const deactivate = (pg: PGlite, u: PhoneUser, table: 'accounts' | 'users') =>
  table === 'accounts' ? pg.query(`UPDATE accounts SET account_status='Inactive' WHERE account_id=$1`, [u.accountId]) : pg.query(`UPDATE users SET account_status='Inactive' WHERE user_id=$1`, [u.userId])

const FCM_ENV = ['MOBILE_PUSH_ENABLED', 'FCM_PROJECT_ID', 'FCM_SERVICE_ACCOUNT_JSON']
/** Switch phone push on with a throwaway service account for each test, and restore the environment after. */
export function usePushEnv() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
  const saved = { ...process.env }
  beforeEach(() => {
    process.env.MOBILE_PUSH_ENABLED = 'true'
    process.env.FCM_PROJECT_ID = 'test-project'
    process.env.FCM_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'push-test@test-project.iam.gserviceaccount.com', private_key: privateKey })
  })
  afterEach(() => { for (const name of FCM_ENV) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name] } })
}

export const FCM_SEND_URL = 'https://fcm.googleapis.com/v1/projects/test-project/messages:send'
/** A transport that answers the token exchange and records every message send. `sends(id)` counts sends to one push id. */
export function fakeFcm() {
  const calls: { url: string; body: string }[] = []
  const transport: FcmTransport = async (url, init) => {
    calls.push({ url, body: init.body })
    return url === FCM_SEND_URL ? { status: 200, body: '{}' } : { status: 200, body: JSON.stringify({ access_token: 'test-access', expires_in: 3600 }) }
  }
  const sends = (id?: string) => calls.filter(c => c.url === FCM_SEND_URL && (!id || JSON.parse(c.body).message.fid === id)).length
  return { calls, transport, sends }
}

/** Publish an announcement and release a notice for `userId` one minute after the phone registered. */
export async function releaseAnnouncement(pg: PGlite, userId: number, offset = '1 minute') {
  const a = await pg.query<{ announcement_id: number }>(`INSERT INTO announcements(announcement_status,published_at) VALUES ('Published',CURRENT_TIMESTAMP) RETURNING announcement_id`)
  const t = await pg.query<{ t: string }>(`SELECT (max(registered_at) + INTERVAL '${offset}')::timestamp::text AS t FROM phone_push_devices`)
  return insertNotice(pg, { userId, sourceType: 'Announcement', sourceId: Number(a.rows[0].announcement_id), notificationTimestamp: t.rows[0].t, deliveredAt: t.rows[0].t })
}
