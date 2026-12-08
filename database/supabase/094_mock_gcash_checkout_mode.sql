-- 094_mock_gcash_checkout_mode.sql
-- Additive migration for two-way Mock GCash checkout (borrower payments + librarian refunds)
-- and generated mock GCash receipt PNG tracking. Preserves all prior migrations (001-093) untouched.

ALTER TABLE gcash_payment_settings
  ADD COLUMN IF NOT EXISTS checkout_mode TEXT NOT NULL DEFAULT 'Both',
  ADD COLUMN IF NOT EXISTS mock_auto_verify BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS mock_accept_any_credentials BOOLEAN NOT NULL DEFAULT FALSE;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'gcash_payment_settings'::regclass AND conname = 'gcash_settings_checkout_mode_check'
  ) THEN
    ALTER TABLE gcash_payment_settings
      ADD CONSTRAINT gcash_settings_checkout_mode_check
      CHECK (checkout_mode IN ('MockWallet', 'ManualReceipt', 'Both'));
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
      OR (confirmation_source = 'MockGCash' AND print_cash_payment_id IS NULL AND online_payment_attempt_id IS NULL
          AND payment_method = 'GCash' AND gcash_reference IS NOT NULL AND transaction_fee_centavos = 0)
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
      OR (confirmation_source = 'MockGCash' AND print_cash_payment_id IS NULL
          AND payment_method = 'GCash' AND gcash_reference IS NOT NULL AND transaction_fee_centavos = 0)
    );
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
      OR (confirmation_source = 'MockGCash' AND online_payment_attempt_id IS NULL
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
      OR (confirmation_source = 'MockGCash'
          AND payment_method = 'GCash' AND gcash_reference IS NOT NULL AND transaction_fee_centavos = 0)
    );
  END IF;
END $$;

-- Stores Mock GCash payment & refund receipt sessions (never stores PINs).
CREATE TABLE IF NOT EXISTS mock_gcash_checkouts (
  mock_checkout_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  direction TEXT NOT NULL CHECK (direction IN ('BorrowerPayment', 'AdminRefund')),
  account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  user_id BIGINT NOT NULL REFERENCES users(user_id),
  request_key UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('Printing', 'Fine', 'LostBook', 'Other', 'PrintingRefund')),
  target_id BIGINT CHECK (target_id IS NULL OR target_id > 0),
  print_refund_id UUID REFERENCES print_payment_refunds(refund_id),
  sender_masked_mobile VARCHAR(16) NOT NULL,
  recipient_label VARCHAR(160) NOT NULL,
  amount_php NUMERIC(10,2) NOT NULL CHECK (amount_php > 0),
  gcash_reference CHAR(13) NOT NULL UNIQUE CHECK (gcash_reference ~ '^[0-9]{13}$'),
  status TEXT NOT NULL DEFAULT 'ReceiptGenerated'
    CHECK (status IN ('ReceiptGenerated', 'SentToAdmin', 'Settled')),
  receipt_storage_key TEXT NOT NULL UNIQUE,
  receipt_mime_type TEXT NOT NULL DEFAULT 'image/png' CHECK (receipt_mime_type = 'image/png'),
  receipt_byte_size INTEGER NOT NULL CHECK (receipt_byte_size > 0 AND receipt_byte_size <= 3145728),
  receipt_sha256 CHAR(64) NOT NULL CHECK (receipt_sha256 ~ '^[a-f0-9]{64}$'),
  gcash_submission_id UUID REFERENCES gcash_payment_submissions(submission_id),
  print_receipt_id BIGINT REFERENCES print_payment_receipts(print_receipt_id),
  fine_payment_receipt_id BIGINT REFERENCES fine_payment_receipts(fine_payment_receipt_id),
  service_payment_id BIGINT REFERENCES library_service_cash_payments(service_payment_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  UNIQUE (account_id, request_key),
  CHECK (
    (direction = 'BorrowerPayment' AND target_id IS NOT NULL AND print_refund_id IS NULL)
    OR (direction = 'AdminRefund' AND print_refund_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS mock_gcash_checkouts_owner_idx
  ON mock_gcash_checkouts(account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS mock_gcash_checkouts_pending_bill_idx
  ON mock_gcash_checkouts(user_id, kind, target_id, created_at DESC)
  WHERE direction = 'BorrowerPayment' AND status = 'ReceiptGenerated';

ALTER TABLE mock_gcash_checkouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mock_gcash_checkouts FROM PUBLIC, anon, authenticated;
