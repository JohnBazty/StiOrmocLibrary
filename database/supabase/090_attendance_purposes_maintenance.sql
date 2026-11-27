-- Phase 3b: Configurable library attendance purposes maintenance table (with RLS).
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS attendance_purposes (
  purpose_id SERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  counts_seat BOOLEAN NOT NULL DEFAULT TRUE,
  service_kind VARCHAR(20) NOT NULL DEFAULT 'General'
    CHECK (service_kind IN ('General', 'Borrowing', 'Printing')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100 CHECK (sort_order >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE attendance_purposes ENABLE ROW LEVEL SECURITY;

INSERT INTO attendance_purposes (name, counts_seat, service_kind, is_active, sort_order)
VALUES
  ('Library Visit', TRUE, 'General', TRUE, 10),
  ('Study', TRUE, 'General', TRUE, 20),
  ('Research', TRUE, 'General', TRUE, 30),
  ('Book Borrowing', TRUE, 'Borrowing', TRUE, 40),
  ('Printing', FALSE, 'Printing', TRUE, 50),
  ('Photocopy', FALSE, 'Printing', TRUE, 60)
ON CONFLICT (name) DO NOTHING;
