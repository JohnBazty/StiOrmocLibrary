/** Availability of an active physical book copy before applying borrower and queue rules. */
export const borrowableBookCopySql = `pc.material_id IS NOT NULL
  AND pc.availability_status = 'Available'
  AND pc.condition_status NOT IN ('Lost','Damaged','For Repair')
  AND NOT EXISTS (
    SELECT 1 FROM borrow_transactions bt
    WHERE (bt.physical_copy_id = pc.physical_copy_id OR bt.material_id = pc.material_id)
      AND bt.transaction_status IN ('Pending','Borrowed','Overdue')
      AND to_jsonb(bt)->>'lost_confirmed_at' IS NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM in_library_uses iu WHERE iu.physical_copy_id = pc.physical_copy_id AND iu.ended_at IS NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM reservations r WHERE r.assigned_physical_copy_id = pc.physical_copy_id
      AND r.reservation_status IN ('pending','approved','ready_for_pickup')
  )`
