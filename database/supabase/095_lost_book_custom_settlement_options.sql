-- Lost book rules: librarian-defined custom settlement options selectable at desk confirmation.
SET LOCAL lock_timeout = '5s';

ALTER TABLE lost_book_settings
  ADD COLUMN IF NOT EXISTS custom_settlement_options JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'lost_book_settings'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%allow_replace_copy%'
  LOOP
    EXECUTE format('ALTER TABLE lost_book_settings DROP CONSTRAINT IF EXISTS %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE lost_book_settings
  DROP CONSTRAINT IF EXISTS lost_book_settings_custom_options_array;

ALTER TABLE lost_book_settings
  ADD CONSTRAINT lost_book_settings_custom_options_array
  CHECK (jsonb_typeof(custom_settlement_options) = 'array');

ALTER TABLE lost_book_reports
  ADD COLUMN IF NOT EXISTS custom_settlement_option_id TEXT,
  ADD COLUMN IF NOT EXISTS custom_settlement_label TEXT
    CHECK (custom_settlement_label IS NULL OR length(trim(custom_settlement_label)) <= 120);
