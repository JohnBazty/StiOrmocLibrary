import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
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
