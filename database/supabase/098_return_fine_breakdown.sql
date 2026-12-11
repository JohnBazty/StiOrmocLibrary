-- New returns retain the calculation under the policy and schedule in effect at confirmation.
ALTER TABLE public.borrow_transactions
  ADD COLUMN IF NOT EXISTS return_fine_breakdown jsonb;

COMMENT ON COLUMN public.borrow_transactions.return_fine_breakdown IS
  'Final overdue fine calculation recorded with the return. NULL for legacy returns without calculation evidence.';
