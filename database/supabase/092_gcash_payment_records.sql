-- Phase 1: Record-only Cash & GCash payment records foundation.
-- Additive migration: preserves all existing Xendit and Pay-Later tables/rows untouched.

ALTER TABLE gcash_payment_settings
  ADD COLUMN IF NOT EXISTS account_name VARCHAR(120) NOT NULL DEFAULT 'STI College Ormoc Library',
  ADD COLUMN IF NOT EXISTS mobile_number VARCHAR(11),
  ADD COLUMN IF NOT EXISTS qr_storage_key TEXT,
  ADD COLUMN IF NOT EXISTS qr_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS instructions TEXT;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'gcash_payment_settings'::regclass AND conname = 'gcash_settings_mobile_check'
  ) THEN
    ALTER TABLE gcash_payment_settings
      ADD CONSTRAINT gcash_settings_mobile_check
      CHECK (mobile_number IS NULL OR mobile_number ~ '^09[0-9]{9}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'gcash_payment_settings'::regclass AND conname = 'gcash_settings_account_name_check'
  ) THEN
    ALTER TABLE gcash_payment_settings
      ADD CONSTRAINT gcash_settings_account_name_check
      CHECK (length(trim(account_name)) BETWEEN 1 AND 120);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS gcash_payment_submissions (
  submission_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  user_id BIGINT NOT NULL REFERENCES users(user_id),
  print_request_id BIGINT REFERENCES print_requests(request_id),
  fine_id BIGINT REFERENCES fines(fine_id),
  lost_book_report_id BIGINT REFERENCES lost_book_reports(lost_book_report_id),
  service_charge_id BIGINT REFERENCES library_service_charges(charge_id),
  amount_php NUMERIC(10,2) NOT NULL CHECK (amount_php > 0),
  gcash_reference CHAR(13) NOT NULL CHECK (gcash_reference ~ '^[0-9]{13}$'),
  sender_mobile VARCHAR(11) CHECK (sender_mobile IS NULL OR sender_mobile ~ '^09[0-9]{9}$'),
  receipt_storage_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg')),
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 3145728),
  sha256 CHAR(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  review_status TEXT NOT NULL DEFAULT 'Pending' CHECK (review_status IN ('Pending', 'Verified', 'Rejected', 'Cancelled')),
  reviewed_by_user_id BIGINT REFERENCES users(user_id),
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  request_key UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (num_nonnulls(print_request_id, fine_id, lost_book_report_id, service_charge_id) = 1),
  CHECK (
    (review_status IN ('Pending', 'Cancelled') AND reviewed_by_user_id IS NULL AND reviewed_at IS NULL)
    OR (review_status = 'Verified' AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL)
    OR (review_status = 'Rejected' AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL
        AND review_note IS NOT NULL AND length(trim(review_note)) BETWEEN 10 AND 1000)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS gcash_submission_retry_key
  ON gcash_payment_submissions(user_id, request_key);
CREATE UNIQUE INDEX IF NOT EXISTS gcash_submission_pending_print
  ON gcash_payment_submissions(print_request_id) WHERE review_status = 'Pending' AND print_request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS gcash_submission_pending_fine
  ON gcash_payment_submissions(fine_id) WHERE review_status = 'Pending' AND fine_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS gcash_submission_pending_loss
  ON gcash_payment_submissions(lost_book_report_id) WHERE review_status = 'Pending' AND lost_book_report_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS gcash_submission_pending_service
  ON gcash_payment_submissions(service_charge_id) WHERE review_status = 'Pending' AND service_charge_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS gcash_submission_pending_reference
  ON gcash_payment_submissions(gcash_reference) WHERE review_status = 'Pending';
CREATE INDEX IF NOT EXISTS gcash_submission_owner_history
  ON gcash_payment_submissions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gcash_submission_queue
  ON gcash_payment_submissions(review_status, created_at DESC);

CREATE TABLE IF NOT EXISTS gcash_payment_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id UUID NOT NULL REFERENCES gcash_payment_submissions(submission_id),
  actor_account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  event_type TEXT NOT NULL CHECK (event_type IN ('Submitted', 'Cancelled', 'Verified', 'Rejected', 'ReceiptReversed')),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS gcash_payment_event_history
  ON gcash_payment_events(submission_id, event_id);

-- Extend receipt tables with GCash reference/submission links and update 040 source constraints.

ALTER TABLE print_payment_receipts
  ALTER COLUMN print_cash_payment_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS gcash_reference CHAR(13),
  ADD COLUMN IF NOT EXISTS gcash_submission_id UUID UNIQUE REFERENCES gcash_payment_submissions(submission_id),
  ADD COLUMN IF NOT EXISTS reversed_by_user_id BIGINT REFERENCES users(user_id),
  ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reversal_reason TEXT,
  ADD COLUMN IF NOT EXISTS confirmation_source TEXT NOT NULL DEFAULT 'Legacy',
  ADD COLUMN IF NOT EXISTS transaction_fee_centavos BIGINT NOT NULL DEFAULT 0;

ALTER TABLE print_payment_receipts ALTER COLUMN confirmation_source SET DEFAULT 'Staff';

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'print_payment_receipts'::regclass AND conname = 'print_receipt_gcash_ref_check'
  ) THEN
    ALTER TABLE print_payment_receipts
      ADD CONSTRAINT print_receipt_gcash_ref_check
      CHECK (gcash_reference IS NULL OR gcash_reference ~ '^[0-9]{13}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'print_payment_receipts'::regclass AND conname = 'print_receipt_status_check'
  ) THEN
    ALTER TABLE print_payment_receipts
      ADD CONSTRAINT print_receipt_status_check
      CHECK (
        (receipt_status = 'Issued' AND reversed_by_user_id IS NULL AND reversed_at IS NULL AND reversal_reason IS NULL)
        OR (receipt_status = 'Reversed' AND reversed_by_user_id IS NOT NULL AND reversed_at IS NOT NULL
            AND reversal_reason IS NOT NULL AND length(trim(reversal_reason)) BETWEEN 3 AND 1000)
      );
  END IF;

  ALTER TABLE print_payment_receipts DROP CONSTRAINT IF EXISTS print_payment_source;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'print_payment_receipts' AND column_name = 'online_payment_attempt_id'
  ) THEN
    ALTER TABLE print_payment_receipts ADD CONSTRAINT print_payment_source CHECK (
      (confirmation_source = 'Legacy' AND print_cash_payment_id IS NOT NULL AND online_payment_attempt_id IS NULL AND transaction_fee_centavos = 0)
      OR (confirmation_source = 'Staff' AND print_cash_payment_id IS NOT NULL AND online_payment_attempt_id IS NULL
          AND received_by_user_id IS NOT NULL AND payment_method = 'Cash' AND transaction_fee_centavos = 0)
      OR (confirmation_source = 'Staff' AND print_cash_payment_id IS NULL AND online_payment_attempt_id IS NULL
          AND received_by_user_id IS NOT NULL AND payment_method = 'GCash' AND gcash_reference IS NOT NULL AND transaction_fee_centavos = 0)
      OR (confirmation_source = 'Xendit' AND print_cash_payment_id IS NULL AND online_payment_attempt_id IS NOT NULL
          AND received_by_user_id IS NULL AND payment_method <> 'Cash')
    );
  ELSE
    ALTER TABLE print_payment_receipts ADD CONSTRAINT print_payment_source CHECK (
      (confirmation_source = 'Legacy' AND print_cash_payment_id IS NOT NULL AND transaction_fee_centavos = 0)
      OR (confirmation_source = 'Staff' AND print_cash_payment_id IS NOT NULL
          AND received_by_user_id IS NOT NULL AND payment_method = 'Cash' AND transaction_fee_centavos = 0)
      OR (confirmation_source = 'Staff' AND print_cash_payment_id IS NULL
          AND received_by_user_id IS NOT NULL AND payment_method = 'GCash' AND gcash_reference IS NOT NULL AND transaction_fee_centavos = 0)
    );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS print_receipt_issued_gcash_ref
  ON print_payment_receipts(gcash_reference)
  WHERE receipt_status = 'Issued' AND gcash_reference IS NOT NULL;

ALTER TABLE fine_payment_receipts
  ADD COLUMN IF NOT EXISTS gcash_reference CHAR(13),
  ADD COLUMN IF NOT EXISTS gcash_submission_id UUID UNIQUE REFERENCES gcash_payment_submissions(submission_id),
  ADD COLUMN IF NOT EXISTS confirmation_source TEXT NOT NULL DEFAULT 'Legacy',
  ADD COLUMN IF NOT EXISTS transaction_fee_centavos BIGINT NOT NULL DEFAULT 0;

ALTER TABLE fine_payment_receipts ALTER COLUMN confirmation_source SET DEFAULT 'Staff';

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'fine_payment_receipts'::regclass AND conname = 'fine_receipt_gcash_ref_check'
  ) THEN
    ALTER TABLE fine_payment_receipts
      ADD CONSTRAINT fine_receipt_gcash_ref_check
      CHECK (gcash_reference IS NULL OR gcash_reference ~ '^[0-9]{13}$');
  END IF;

  ALTER TABLE fine_payment_receipts DROP CONSTRAINT IF EXISTS fine_payment_source;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'fine_payment_receipts' AND column_name = 'online_payment_attempt_id'
  ) THEN
    ALTER TABLE fine_payment_receipts ADD CONSTRAINT fine_payment_source CHECK (
      (confirmation_source = 'Legacy' AND online_payment_attempt_id IS NULL AND transaction_fee_centavos = 0)
      OR (confirmation_source = 'Staff' AND online_payment_attempt_id IS NULL AND received_by_user_id IS NOT NULL
          AND payment_method = 'Cash' AND transaction_fee_centavos = 0)
      OR (confirmation_source = 'Staff' AND online_payment_attempt_id IS NULL AND received_by_user_id IS NOT NULL
          AND payment_method = 'GCash' AND gcash_reference IS NOT NULL AND transaction_fee_centavos = 0)
      OR (confirmation_source = 'Xendit' AND online_payment_attempt_id IS NOT NULL
          AND received_by_user_id IS NULL AND payment_method <> 'Cash')
    );
  ELSE
    ALTER TABLE fine_payment_receipts ADD CONSTRAINT fine_payment_source CHECK (
      (confirmation_source = 'Legacy' AND transaction_fee_centavos = 0)
      OR (confirmation_source = 'Staff' AND received_by_user_id IS NOT NULL
          AND payment_method = 'Cash' AND transaction_fee_centavos = 0)
      OR (confirmation_source = 'Staff' AND received_by_user_id IS NOT NULL
          AND payment_method = 'GCash' AND gcash_reference IS NOT NULL AND transaction_fee_centavos = 0)
    );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS fine_receipt_issued_gcash_ref
  ON fine_payment_receipts(gcash_reference)
  WHERE receipt_status = 'Issued' AND gcash_reference IS NOT NULL;

ALTER TABLE library_service_cash_payments
  ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20) NOT NULL DEFAULT 'Cash',
  ADD COLUMN IF NOT EXISTS gcash_reference CHAR(13),
  ADD COLUMN IF NOT EXISTS gcash_submission_id UUID UNIQUE REFERENCES gcash_payment_submissions(submission_id);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'library_service_cash_payments'::regclass AND conname = 'service_payment_method_check'
  ) THEN
    ALTER TABLE library_service_cash_payments
      ADD CONSTRAINT service_payment_method_check
      CHECK (
        (payment_method = 'Cash' AND gcash_reference IS NULL AND gcash_submission_id IS NULL)
        OR (payment_method = 'GCash' AND gcash_reference IS NOT NULL AND gcash_reference ~ '^[0-9]{13}$')
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS service_payment_issued_gcash_ref
  ON library_service_cash_payments(gcash_reference)
  WHERE receipt_status = 'Issued' AND gcash_reference IS NOT NULL;

ALTER TABLE gcash_payment_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gcash_payment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gcash_payment_submissions, gcash_payment_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE gcash_payment_events_event_id_seq FROM PUBLIC, anon, authenticated;
