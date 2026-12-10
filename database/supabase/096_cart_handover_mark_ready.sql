-- a65b4d8 requires staff to Mark ready a cart handover before checkout, but the
-- cart rule from 027 never allowed 'ready_for_pickup' or a ready time, so Mark
-- ready failed with a check-constraint error. Allow it; keep the copy and
-- status rules, and keep ready_at empty while the cart is only approved.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE reservations DROP CONSTRAINT IF EXISTS ck_cart_handover_assignment;
ALTER TABLE reservations ADD CONSTRAINT ck_cart_handover_assignment CHECK (
  request_kind <> 'CartHandover' OR (
    assigned_physical_copy_id IS NOT NULL AND accession_id IS NOT NULL
    AND reservation_status IN ('approved','ready_for_pickup','claimed','cancelled','expired')
    AND (reservation_status <> 'approved' OR ready_at IS NULL)
  )
);
COMMIT;
