-- Phase 3a: Configurable per-title borrowable copy limit and borrow/return grace periods.
SET LOCAL lock_timeout = '5s';

ALTER TABLE titles
  ADD COLUMN IF NOT EXISTS max_borrowable_copies INTEGER NULL;

ALTER TABLE titles
  DROP CONSTRAINT IF EXISTS titles_max_borrowable_copies_check,
  ADD CONSTRAINT titles_max_borrowable_copies_check
    CHECK (max_borrowable_copies IS NULL OR max_borrowable_copies >= 1);

ALTER TABLE borrowing_policy_versions
  ADD COLUMN IF NOT EXISTS borrow_grace_period_minutes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS return_grace_period_minutes INTEGER NOT NULL DEFAULT 0;

ALTER TABLE borrowing_policy_versions
  DROP CONSTRAINT IF EXISTS borrowing_policy_versions_borrow_grace_check,
  ADD CONSTRAINT borrowing_policy_versions_borrow_grace_check
    CHECK (borrow_grace_period_minutes BETWEEN 0 AND 1440),
  DROP CONSTRAINT IF EXISTS borrowing_policy_versions_return_grace_check,
  ADD CONSTRAINT borrowing_policy_versions_return_grace_check
    CHECK (return_grace_period_minutes BETWEEN 0 AND 1440);
