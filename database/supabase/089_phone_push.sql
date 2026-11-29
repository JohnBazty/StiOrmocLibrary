-- Phone push (FCM) registration and delivery queue. Additive and safe to run twice.
-- DRAFT FOR REVIEW: not applied to any database. Merging this file runs nothing; a person applies it later.
-- A phone registers one FCM id per account. Its row is tied to the sign-in session that registered it,
-- so a session that ends (sign-out, password change, takeover) stops the pushes (see phone-push.ts).
CREATE TABLE IF NOT EXISTS phone_push_devices (
 device_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id BIGINT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
 fcm_id TEXT NOT NULL UNIQUE,
 session_id UUID NOT NULL REFERENCES library_login_sessions(session_id) ON DELETE CASCADE,
 auth_version INTEGER NOT NULL,
 active BOOLEAN NOT NULL DEFAULT TRUE,
 registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Deleting a session or an account takes its phone row with it; the index serves that cascade.
CREATE INDEX IF NOT EXISTS phone_push_devices_session_idx ON phone_push_devices(session_id);
-- One active phone per account: registering a new phone moves push to it.
CREATE UNIQUE INDEX IF NOT EXISTS phone_push_one_active_per_account ON phone_push_devices(account_id) WHERE active;
CREATE TABLE IF NOT EXISTS phone_push_deliveries (
 delivery_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 device_id BIGINT NOT NULL REFERENCES phone_push_devices(device_id) ON DELETE CASCADE,
 notification_id BIGINT NOT NULL REFERENCES notifications(notification_id) ON DELETE CASCADE,
 category TEXT NOT NULL CHECK(category IN ('announcement','reservation_ready','due_soon','overdue','fine','clearance','print_ready')),
 attempts INTEGER NOT NULL DEFAULT 0,
 state TEXT NOT NULL DEFAULT 'Pending' CHECK(state IN ('Pending','Accepted','Retired','Failed','Dropped')),
 next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 accepted_at TIMESTAMPTZ,
 UNIQUE(device_id,notification_id)
);
CREATE INDEX IF NOT EXISTS phone_push_pending ON phone_push_deliveries(device_id,next_attempt_at) WHERE state='Pending';
ALTER TABLE phone_push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE phone_push_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON phone_push_devices,phone_push_deliveries FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE phone_push_devices_device_id_seq,phone_push_deliveries_delivery_id_seq FROM PUBLIC,anon,authenticated;
