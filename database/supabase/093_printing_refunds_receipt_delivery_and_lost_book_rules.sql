-- Phase 2: Record-only Printing Refunds, Admin/Staff Proof Receipt Delivery, and Lost-Book Rules Maintenance.
-- Additive migration targeting public schema only. Preserves all prior migrations (001-092) untouched.

CREATE TABLE IF NOT EXISTS print_payment_refunds (
  refund_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_number VARCHAR(32) UNIQUE,
  request_id BIGINT NOT NULL REFERENCES print_requests(request_id),
  user_id BIGINT NOT NULL REFERENCES users(user_id),
  requested_by_account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  initiated_by TEXT NOT NULL CHECK (initiated_by IN ('Borrower', 'Librarian')),
  refund_method TEXT NOT NULL CHECK (refund_method IN ('Cash', 'GCash')),
  refund_amount_php NUMERIC(10,2) NOT NULL CHECK (refund_amount_php > 0),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 10 AND 1000),
  recipient_gcash_name VARCHAR(120),
  recipient_gcash_mobile VARCHAR(11) CHECK (recipient_gcash_mobile IS NULL OR recipient_gcash_mobile ~ '^09[0-9]{9}$'),
  refund_status TEXT NOT NULL DEFAULT 'Requested'
    CHECK (refund_status IN ('Requested', 'Approved', 'Completed', 'Rejected', 'Cancelled')),
  reviewed_by_user_id BIGINT REFERENCES users(user_id),
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  completed_by_user_id BIGINT REFERENCES users(user_id),
  completed_at TIMESTAMPTZ,
  completion_note TEXT,
  gcash_refund_reference CHAR(13) CHECK (gcash_refund_reference IS NULL OR gcash_refund_reference ~ '^[0-9]{13}$'),
  proof_storage_key TEXT UNIQUE,
  proof_mime_type TEXT CHECK (proof_mime_type IS NULL OR proof_mime_type IN ('image/png', 'image/jpeg')),
  proof_byte_size INTEGER CHECK (proof_byte_size IS NULL OR (proof_byte_size > 0 AND proof_byte_size <= 3145728)),
  proof_sha256 CHAR(64) CHECK (proof_sha256 IS NULL OR proof_sha256 ~ '^[a-f0-9]{64}$'),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  request_key UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    refund_method = 'Cash'
    OR (recipient_gcash_name IS NOT NULL AND length(trim(recipient_gcash_name)) BETWEEN 1 AND 120
        AND recipient_gcash_mobile IS NOT NULL)
  ),
  CHECK (
    (refund_status IN ('Requested', 'Cancelled') AND completed_by_user_id IS NULL AND completed_at IS NULL)
    OR (refund_status = 'Approved' AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL
        AND completed_by_user_id IS NULL AND completed_at IS NULL)
    OR (refund_status = 'Rejected' AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL
        AND review_note IS NOT NULL AND length(trim(review_note)) BETWEEN 10 AND 1000
        AND completed_by_user_id IS NULL AND completed_at IS NULL)
    OR (refund_status = 'Completed' AND completed_by_user_id IS NOT NULL AND completed_at IS NOT NULL
        AND refund_number IS NOT NULL
        AND (refund_method = 'Cash' OR (gcash_refund_reference IS NOT NULL AND proof_storage_key IS NOT NULL)))
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS print_refund_retry_key
  ON print_payment_refunds(requested_by_account_id, request_key);
CREATE UNIQUE INDEX IF NOT EXISTS print_refund_one_open_per_request
  ON print_payment_refunds(request_id)
  WHERE refund_status IN ('Requested', 'Approved');
CREATE UNIQUE INDEX IF NOT EXISTS print_refund_completed_gcash_ref
  ON print_payment_refunds(gcash_refund_reference)
  WHERE refund_status = 'Completed' AND gcash_refund_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS print_refund_queue_idx
  ON print_payment_refunds(refund_status, created_at DESC);
CREATE INDEX IF NOT EXISTS print_refund_user_idx
  ON print_payment_refunds(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS print_payment_refund_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  refund_id UUID NOT NULL REFERENCES print_payment_refunds(refund_id),
  actor_account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  event_type TEXT NOT NULL CHECK (event_type IN ('Requested', 'Cancelled', 'Approved', 'Rejected', 'Completed', 'ReceiptSent')),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS print_refund_event_history
  ON print_payment_refund_events(refund_id, event_id);

CREATE TABLE IF NOT EXISTS payment_receipt_deliveries (
  delivery_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_kind TEXT NOT NULL CHECK (receipt_kind IN ('Printing', 'Fine', 'ServiceCharge', 'PrintingRefund')),
  print_receipt_id BIGINT REFERENCES print_payment_receipts(print_receipt_id),
  fine_payment_receipt_id BIGINT REFERENCES fine_payment_receipts(fine_payment_receipt_id),
  service_payment_id BIGINT REFERENCES library_service_cash_payments(service_payment_id),
  print_refund_id UUID REFERENCES print_payment_refunds(refund_id),
  recipient_user_id BIGINT NOT NULL REFERENCES users(user_id),
  sent_by_user_id BIGINT NOT NULL REFERENCES users(user_id),
  sent_by_account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  delivery_channel TEXT NOT NULL CHECK (delivery_channel IN ('InApp', 'Email', 'Both')),
  email_status TEXT NOT NULL DEFAULT 'NotRequested' CHECK (email_status IN ('NotRequested', 'Sent', 'Failed')),
  email_error_code TEXT,
  message_note TEXT CHECK (message_note IS NULL OR length(trim(message_note)) <= 500),
  proof_storage_key TEXT UNIQUE,
  proof_mime_type TEXT CHECK (proof_mime_type IS NULL OR proof_mime_type IN ('image/png', 'image/jpeg')),
  proof_byte_size INTEGER CHECK (proof_byte_size IS NULL OR (proof_byte_size > 0 AND proof_byte_size <= 3145728)),
  proof_sha256 CHAR(64) CHECK (proof_sha256 IS NULL OR proof_sha256 ~ '^[a-f0-9]{64}$'),
  request_key UUID NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (num_nonnulls(print_receipt_id, fine_payment_receipt_id, service_payment_id, print_refund_id) = 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS receipt_delivery_retry_key
  ON payment_receipt_deliveries(sent_by_account_id, request_key);
CREATE INDEX IF NOT EXISTS receipt_delivery_recipient_idx
  ON payment_receipt_deliveries(recipient_user_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS receipt_delivery_print_idx
  ON payment_receipt_deliveries(print_receipt_id, sent_at DESC) WHERE print_receipt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS receipt_delivery_fine_idx
  ON payment_receipt_deliveries(fine_payment_receipt_id, sent_at DESC) WHERE fine_payment_receipt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS receipt_delivery_service_idx
  ON payment_receipt_deliveries(service_payment_id, sent_at DESC) WHERE service_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS receipt_delivery_refund_idx
  ON payment_receipt_deliveries(print_refund_id, sent_at DESC) WHERE print_refund_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS lost_book_settings (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  allow_replace_copy BOOLEAN NOT NULL DEFAULT TRUE,
  allow_pay_book_price BOOLEAN NOT NULL DEFAULT TRUE,
  require_same_title_edition BOOLEAN NOT NULL DEFAULT TRUE,
  replacement_deadline_days INTEGER CHECK (replacement_deadline_days IS NULL OR replacement_deadline_days BETWEEN 1 AND 90),
  allow_supplier_quotation_fallback BOOLEAN NOT NULL DEFAULT TRUE,
  borrower_instructions TEXT CHECK (borrower_instructions IS NULL OR length(trim(borrower_instructions)) <= 1000),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by_user_id BIGINT REFERENCES users(user_id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (allow_replace_copy OR allow_pay_book_price)
);

INSERT INTO lost_book_settings(singleton) VALUES (TRUE) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS lost_book_setting_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  version BIGINT NOT NULL UNIQUE CHECK (version > 0),
  snapshot JSONB NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 1000),
  actor_user_id BIGINT NOT NULL REFERENCES users(user_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE print_payment_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE print_payment_refund_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_receipt_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE lost_book_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE lost_book_setting_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON print_payment_refunds, print_payment_refund_events, payment_receipt_deliveries,
  lost_book_settings, lost_book_setting_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE print_payment_refund_events_event_id_seq, lost_book_setting_events_event_id_seq
  FROM PUBLIC, anon, authenticated;
