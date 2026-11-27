-- Phase 3d: Single active semester guard and Option 1 student year-level promotion tracking.
-- Note: Student Import Option 2 (end-of-semester auto-deactivation) is intentionally excluded.
SET LOCAL lock_timeout = '5s';

CREATE UNIQUE INDEX IF NOT EXISTS idx_enrollment_semesters_single_active
  ON enrollment_semesters ((1))
  WHERE started_at IS NOT NULL AND ended_at IS NULL;

ALTER TABLE enrollment_roster_students
  ADD COLUMN IF NOT EXISTS previous_year_level VARCHAR(50) NULL,
  ADD COLUMN IF NOT EXISTS promoted_automatically BOOLEAN NOT NULL DEFAULT FALSE;
