# Payment Integration Overhaul: Record-Only Cash & Dedicated GCash UI

- **Date created:** 2026-12-07
- **Date last updated:** 2026-12-08
- **Status:** `inprogress`
- **Delivery model:** 4 lean phases (one branch/PR per phase from `main`, tests first, live DB migration only with Ethan's explicit go-ahead)
- **Migrations tracker (per `.cursor/agent-protocol.md`):** Latest applied migration is `091_student_promotion_rules.sql` (2026-11-28); next available number is **`092`** (`092_gcash_payment_records.sql` in Phase 1).

---

## Why

- The current payment system runs a Xendit sandbox gateway, webhook receiver, transaction fee calculator, school-bank/payout ledger (`LibraryFundsPage.tsx`, `money-out.service.ts`), and a JSON virtual side-ledger (`payments.preview.ts` / `hosted_payment_preview`) that overlays temporary `PreviewCredit` balances across services instead of settling real Postgres obligations.
- Printing also currently exposes a 3-step **"Pay Later"** credit loop (`print_deferred_approvals`, `PayLaterNotice.tsx`, `printing-deferred.service.ts`) that extends consumable credit not found in `Final-Draft.pdf` and is not checked by `clearance.service.ts` (allowing unpaid Pay-Later print jobs to appear `Cleared`).
- Overhauling payments to a **record-only Cash + dedicated GCash UI** model re-aligns the system with `docs/source-of-truth.md` and `agent.md` (*"Fine settlement supports cash and manually verified GCash references/receipt metadata; no automated payment gateway is in scope"*), makes Postgres receipt tables the single source of truth, removes added fees (`₱0.00`), and simplifies daily operations for non-technical students and staff.

---

## Confirmed Owner Scope & Decisions (2026-12-07)

- **Record-type payments only (`₱0.00` fee):** Every settled payment is an authoritative database `Payment Record` (`print_payment_receipts`, `fine_payment_receipts`, `library_service_cash_payments`). Retire Xendit sessions, webhooks, fee rules, refund payouts, school banks, top-ups, withdrawals, and `localPaymentPreview` overlays.
- **Pay Later removed:** Remove the Pay-Later credit workflow from UI and routes (`PayLaterNotice.tsx`, the `"Approve pay later"` mode in `PrintCounterPaymentDialog.tsx`, and `/requests/:id/pay-later*` routes in `apps/api/src/modules/printing/printing.routes.ts`). Keep historical `print_deferred_approvals` / `print_deferred_events` tables untouched in Postgres so applied migrations stay intact. Students choose only **Pay with GCash** or **Pay at library counter**.
- **One bill per GCash record (batch multi-fine GCash excluded):** Each GCash payment submission or walk-in GCash entry settles **one single obligation** (`print_request_id`, `fine_id`, `lost_book_report_id`, or `service_charge_id`). Multi-fine batch GCash selection is intentionally excluded.
- **Addition 1 — Two GCash Paths (Online Upload + Walk-In Desk Entry):**
  - *Online / Remote:* Student/Faculty uses the dedicated `/payments/gcash` UI to view the library's GCash QR/account details and submit a **13-digit GCash reference number** + **receipt screenshot** (`SelectedFilePreview`) for staff verification.
  - *Walk-In at Counter:* Staff/Librarian switches between **`Cash | GCash`** inside counter payment dialogs (`PrintCounterPaymentDialog.tsx`, `AdminFinesPage.tsx`, `ServiceChargesPanel.tsx`), checks the payer's phone at the desk, enters the **13-digit GCash reference number**, and records the payment immediately without screenshot upload friction.
- **Addition 3 — Verify Printing GCash Directly Inside the Print Queue (Phase 4 Optional Polish):**
  - `AdminPrintingQueuePage.tsx` and `StaffPrintingQueuePage.tsx` display a **`GCash awaiting review`** badge on print requests with a pending GCash submission and provide an inline **Review GCash** drawer/dialog so staff can verify the screenshot and start printing without leaving the queue.
- **Addition 4 — Mistake-Proof 13-Digit GCash Reference Input:**
  - Shared `<GcashReferenceInput />` formats digits visually in readable groups (`0012 345 678901`), stores clean 13-digit strings (`^\d{13}$`), strips spaces/SMS text on paste, displays a live `X / 13 digits` indicator, and runs a live duplicate-reference preflight check before submission (`sti-ux-qa-critic` Gate 3).
- **Addition 5 — Librarian-Only "Reverse Record" Instead of Gateway Refunds:**
  - Replace Xendit refund requests/payouts with **Librarian-only Payment Record Reversal** (`receipt_status = 'Reversed'`, required audit reason `>= 10` characters, recording `reversed_by_user_id` and `reversed_at`, never deleting rows) across **Fines & Lost Books**, **Printing**, and **Service Charges**, reopening the unpaid balance, refreshing clearance, and notifying the user.

---

## How — 4-Phase Delivery Plan

### Phase 1 — Database Foundation & Core GCash Record API (`feat/gcash-payments-phase-1-backend`)

- **Goal:** Land additive schema support and the server-side GCash submission, duplicate-reference lock, receiver configuration, and verification/rejection API without breaking existing screens while Phase 2 UI is not yet merged.

1. **Additive Migration (`database/supabase/092_gcash_payment_records.sql`):**
   - **Extend `gcash_payment_settings`:** Add `account_name VARCHAR(120) NOT NULL DEFAULT 'STI College Ormoc Library'`, `mobile_number VARCHAR(11)` (`CHECK (mobile_number IS NULL OR mobile_number ~ '^09[0-9]{9}$')`), `qr_storage_key TEXT`, `qr_updated_at TIMESTAMPTZ`, and `instructions TEXT`.
   - **Create `gcash_payment_submissions` & `gcash_payment_events`:**
     - `submission_id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `account_id BIGINT NOT NULL REFERENCES accounts(account_id)`, `user_id BIGINT NOT NULL REFERENCES users(user_id)`.
     - Polymorphic single-bill target: `print_request_id BIGINT REFERENCES print_requests(request_id)`, `fine_id BIGINT REFERENCES fines(fine_id)`, `lost_book_report_id BIGINT REFERENCES lost_book_reports(lost_book_report_id)`, `service_charge_id BIGINT REFERENCES library_service_charges(charge_id)`, with `CHECK (num_nonnulls(print_request_id, fine_id, lost_book_report_id, service_charge_id) = 1)`.
     - Payment fields: `amount_php NUMERIC(10,2) NOT NULL CHECK (amount_php > 0)`, `gcash_reference CHAR(13) NOT NULL CHECK (gcash_reference ~ '^[0-9]{13}$')`, `sender_mobile VARCHAR(11) CHECK (sender_mobile IS NULL OR sender_mobile ~ '^09[0-9]{9}$')`.
     - Receipt screenshot metadata (stored in private storage, never base64 in DB): `receipt_storage_key TEXT NOT NULL UNIQUE`, `mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg'))`, `byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 3145728)`, `sha256 CHAR(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$')`.
     - Review state: `review_status TEXT NOT NULL DEFAULT 'Pending' CHECK (review_status IN ('Pending', 'Verified', 'Rejected', 'Cancelled'))`, `reviewed_by_user_id BIGINT REFERENCES users(user_id)`, `reviewed_at TIMESTAMPTZ`, `review_note TEXT`, `version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0)`, `request_key UUID NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
     - Partial unique indexes: at most one `Pending` submission per target bill (`print_request_id`, `fine_id`, `lost_book_report_id`, `service_charge_id` `WHERE review_status = 'Pending'`), unique `(user_id, request_key)` for retry idempotency, and unique `gcash_reference` among pending submissions (`WHERE review_status = 'Pending'`).
     - `gcash_payment_events`: append-only audit log (`Submitted`, `Cancelled`, `Verified`, `Rejected`, `ReceiptReversed`).
   - **Update Receipt Tables & Fix `040` Check Constraints:**
     - Add `gcash_reference CHAR(13) CHECK (gcash_reference IS NULL OR gcash_reference ~ '^[0-9]{13}$')` and `gcash_submission_id UUID UNIQUE REFERENCES gcash_payment_submissions(submission_id)` to `print_payment_receipts`, `fine_payment_receipts`, and `library_service_cash_payments`.
     - Add `payment_method VARCHAR(20) NOT NULL DEFAULT 'Cash' CHECK (payment_method IN ('Cash', 'GCash'))` to `library_service_cash_payments`.
     - Ensure `print_payment_receipts` has reversal audit columns (`reversed_by_user_id BIGINT REFERENCES users(user_id)`, `reversed_at TIMESTAMPTZ`, `reversal_reason TEXT`) with the same `Issued`/`Reversed` check constraint used on `fine_payment_receipts` and `library_service_cash_payments`.
     - Replace `print_payment_source` and `fine_payment_source` `CHECK` constraints (introduced in `040_online_payment_foundation.sql`, which restricted `confirmation_source = 'Staff'` to `payment_method = 'Cash'` only) so `confirmation_source = 'Staff'` allows `payment_method = 'Cash'` OR `payment_method = 'GCash'` (with `gcash_reference IS NOT NULL`, `received_by_user_id IS NOT NULL`, `online_payment_attempt_id IS NULL`, `transaction_fee_centavos = 0`, and `print_cash_payment_id IS NULL` on `print_payment_receipts`), while preserving `'Legacy'` and `'Xendit'` branches untouched so historical rows remain valid.
     - Add partial unique indexes `(gcash_reference) WHERE receipt_status = 'Issued' AND gcash_reference IS NOT NULL` on all three receipt tables.
   - **Row-Level Security & Trackers:** Enable RLS and `REVOKE ALL` from `PUBLIC`, `anon`, and `authenticated` on `gcash_payment_submissions`, `gcash_payment_events`, and their sequences. Update `.cursor/agent-protocol.md` migration tracker (`092`) and `docs/schema-context.md`.

2. **Core GCash Record Backend (`apps/api/src/modules/payments/`):**
   - Cross-table 13-digit reference uniqueness check serialized via `pg_advisory_xact_lock(hashtextextended('gcash-ref:' || ref, 0))` so no 13-digit GCash reference can ever settle two bills across any module or race.
   - **Borrower routes (`/api/v1/user/payments`, `Student` & `Faculty` + CSRF):**
     - `GET /gcash-options?kind=Printing|Fine|LostBook|Other&targetId=<id>` — returns authoritative remaining balance, eligibility (`paymentAllowed` + plain-language `blockedReason`), active submission if any, and configured library GCash receiver details (`enabled`, `accountName`, `mobileNumber`, `hasQrImage`, `instructions`).
     - `GET /gcash-qr` — streams the library's configured GCash QR image (`Cache-Control: private, no-store`, `nosniff`).
     - `POST /gcash-reference-check` — validates 13-digit format and checks whether the reference is already pending or recorded on an `Issued` receipt.
     - `POST /gcash-submissions` — multipart upload (`receipt` PNG/JPEG `<= 3 MB` normalized via `payment-proof.storage.ts` + `kind`, `targetId`, `gcashReference`, optional `senderMobile`, `requestKey`); locks target bill, enforces full-balance amount rule, stores image in private storage, inserts `Pending` submission + `Submitted` event, and notifies Staff/Librarian.
     - `GET /gcash-submissions/:id` & `GET /gcash-submissions/:id/receipt-image` — owner-scoped status and screenshot preview.
     - `POST /gcash-submissions/:id/cancel` — cancels an unreviewed `Pending` submission.
     - `GET /transactions` — unified list of Postgres receipts (`Cash` + `GCash`) and user's GCash submissions (`Pending` / `Rejected`).
   - **Staff & Librarian routes (`/api/v1/admin/payments`, CSRF + RBAC):**
     - `GET /` — filterable queue of GCash submissions & payment records (`status`, `kind`, `method`, `search`, `page`); `Staff` is strictly restricted to `kind = 'Printing'` (`403 STAFF_PRINTING_PAYMENTS_ONLY` otherwise).
     - `GET /:id/receipt-image` — staff-scoped private screenshot stream (`Staff` restricted to Printing submissions).
     - `POST /gcash-reference-check` — live duplicate check for walk-in desk entry.
     - `POST /:id/verify` — atomic DB transaction: acquires `gcash-ref` advisory lock + locks submission and target bill `FOR UPDATE`, re-verifies bill balance and unused 13-digit reference, issues official `Payment Record` in `print_payment_receipts` / `fine_payment_receipts` (+ `fine_payment_allocations`) / `library_service_cash_payments` with `payment_method = 'GCash'`, updates bill status to `Paid`, marks submission `Verified`, refreshes `clearance_statuses` (for fines/lost books), and sends in-app notification to payer.
     - `POST /:id/reject` — requires `reason` (`10–1000` chars), marks submission `Rejected` so the borrower can resubmit, and notifies payer.
     - `GET /configuration/gcash`, `PUT /configuration/gcash`, `POST /configuration/gcash/qr` — `library.manage` (Librarian) only.

- **Exit / Verification Gate:** `node --test` unit and disposable-Postgres integration tests pass; `npm run typecheck` and `npm run build` pass; `database-reviewer` + security review pass. Live Supabase apply of `092` runs only with Ethan's explicit go-ahead.

---

### Phase 2 — Dedicated `/payments/gcash` UI, Central Verification Page & Gateway/Pay-Later Retirement (`feat/gcash-payments-phase-2-core-ui`)

- **Goal:** Ship the complete end-to-end record-only payment workflow in the web app and retire Xendit, Library Funds, `localPaymentPreview` overlays, and Printing Pay Later. Governed by `sti-vaadin-design-system` (Vaadin Lumo dimensions, STI `#0b5ea2` / `#132a3f` palette, semantic Error=red / Success=green / Warning=amber / Info=blue) and `sti-ux-qa-critic` (7 quality gates).

1. **Mistake-Proof 13-Digit Reference Input (Addition 4):**
   - Build shared `<GcashReferenceInput />` (`apps/web/src/features/payments/GcashReferenceInput.tsx`): grouped visual display (`0012 345 678901`), clean 13-digit string value (`^\d{13}$`), smart paste parser (extracts 13-digit reference or strips whitespace/SMS text), `X / 13 digits` status pill, debounced/on-blur `/gcash-reference-check`, and Lumo `13px` inline error text (`aria-invalid`, `aria-describedby`).
2. **Dedicated Student/Faculty GCash UI (`/payments/gcash`):**
   - Build `GcashPaymentPage.tsx` (redirecting legacy `/payments/wallet` → `/payments/gcash`):
     - *Pre-flight guard:* If the charge is ineligible (book unreturned/accruing, already paid, or GCash paused), show a clear explanation + direct link back to the bill or counter instructions instead of an active form.
     - *Two-column Lumo layout (stacks cleanly on `<= 639px` mobile with `>= 44px` touch targets):*
       - Left — Library GCash Details & Bill Summary: Charge name, exact amount due (`tabular-nums`), `₱0.00` fee, Library GCash QR image, Account Name, 11-digit Mobile Number + one-click **Copy number** button, and step-by-step plain-language instructions.
       - Right — Record Your GCash Payment: `<GcashReferenceInput />`, optional sender mobile (`09XXXXXXXXX`), read-only full bill amount, and `SelectedFilePreview` receipt chooser (PNG/JPEG `<= 3 MB`, filename, size, uncropped local image preview, remove/replace, preserved on failed submit).
   - Update `PaymentResultPage.tsx` (`/payments/result?submission=<uuid>`) showing `Awaiting staff verification`, `Verified & recorded` (with **Download payment record** PDF CTA), or `Returned for correction` (showing staff's note + **Submit corrected GCash record** CTA).
   - Simplify `<PaymentAction />` to link directly to `/payments/gcash?kind=...&targetId=...` when payable, or show an inline status pill + **View GCash status** / **Resubmit** link when a submission exists.
   - Convert `UserPaymentsPage.tsx` (`/student/transactions`, `/faculty/transactions`) from stacked `<article>` cards to a Vaadin-style `ResponsiveTable` (`Date`, `Service & item`, `Method`, `Reference / Record #`, `Amount`, `Status`, `Actions`).
3. **Central Staff/Librarian Verification Queue & GCash Setup (`/librarian/payments`, `/staff/payments`):**
   - Overhaul `AdminPaymentsPage.tsx` into the **GCash payments** `ResponsiveTable` + receipt verification dialog (`Verify & record payment` / `Return for correction`), and upgrade `GcashAvailabilitySetup.tsx` for Librarian Account Name, Mobile Number, `SelectedFilePreview` QR upload, and availability toggle.
   - Show a `GCash pending` status badge on Printing Queue rows linking directly to `GCash payments`.
4. **Retire Xendit, Library Funds, `localPaymentPreview` & Pay Later:**
   - Unmount `/api/payments/xendit/webhook` in `apps/api/src/app.js`; remove `localPaymentPreview` / `PreviewCredit` overlays from `fines.service.ts`, `clearance.service.ts`, `circulation.service.ts`, `renewal.repository.ts`, `printing.service.ts`, `printing.controller.ts`, `printing-invoice.ts`, `dashboard.repository.ts`, `workspace-tasks.ts`, and `job-runner.jobs.ts`.
   - Remove **Pay Later** (`PayLaterNotice.tsx`, `"Approve pay later"` in `PrintCounterPaymentDialog.tsx`, and `/requests/:id/pay-later*` routes in `printing.routes.ts`); keep **Pay with GCash** and **Pay at library counter** on `PrintRequestForm.tsx` and `StudentPrintingPage.tsx` for both `Print` and `Photocopy`.
   - Remove `LibraryFundsPage.tsx`, `AdminRefundRequests.tsx`, and `PaymentOperationsPanel.tsx` from active routes; redirect `/librarian/funds` → `/librarian/payments` in `App.tsx`; remove `Library funds` from `admin-navigation.ts`; rename `Online payments` to **`GCash payments`** in `admin-navigation.ts` and `PortalLayout.tsx`.

- **Exit / Verification Gate:** Full `npm test`, `npm run typecheck`, `npm run build`, and desktop/mobile browser verification across Student, Faculty, Staff, and Librarian; system is 100% operational end-to-end without Xendit or Pay Later.

---

### Phase 3 — Walk-In Counter GCash, Librarian Record Reversals & Reports (`feat/gcash-payments-phase-3-counter-and-reversals`)

- **Goal:** Add fast front-desk walk-in GCash recording (without screenshot upload friction), Librarian-only mistake recovery, and updated financial reports/PDFs (Additions 1 & 5).

1. **Walk-In Counter `Cash | GCash` Entry (Addition 1):**
   - Extend counter payment endpoints in `printing` (`POST /api/v1/admin/printing/requests/:id/cash-payment`), `fines` (`POST /api/v1/admin/fines/payments`, enforcing `allocations.length === 1` when `paymentMethod === 'GCash'`), and `service-charges` (`POST /api/v1/admin/service-charges/:id/cash-payments`) to accept `Cash` or `GCash` + 13-digit `gcash_reference` using the Phase 1 advisory lock + cross-table duplicate check.
   - Add the **`Cash | GCash (Walk-in)`** selector + `<GcashReferenceInput />` to `PrintCounterPaymentDialog.tsx`, `AdminFinesPage.tsx`, and `ServiceChargesPanel.tsx`.
2. **Librarian-Only Payment Record Reversal (Addition 5):**
   - Add Librarian-only (`library.manage`) receipt reversal endpoints and confirmation dialogs (`reason >= 10` chars, sets `receipt_status = 'Reversed'` without deleting rows, logs `ReceiptReversed` on linked `gcash_payment_submissions`, reopens unpaid balance, refreshes `clearance_statuses`, and notifies borrower):
     - **Fines & Lost Books:** Update `reverseReceipt` (`POST /api/v1/admin/fines/receipts/:receiptId/reverse`) for linked GCash submissions.
     - **Printing:** Add `POST /api/v1/admin/printing/receipts/:id/reverse` (blocked if `job_status = 'Completed'`; recomputes `print_requests.payment_status`).
     - **Service Charges:** Add `POST /api/v1/admin/service-charges/receipts/:id/reverse`.
   - Expose **Reverse payment record** action to Librarians in `AdminPaymentsPage.tsx` and the module receipt views.
3. **Reports & PDF Payment Records:**
   - Update `payment-report.ts`, `live-reports.service.ts`, `fines.pdf.ts`, `printing-receipt.pdf.ts`, and `service-charges.receipt.ts` so all exports and downloadable PDFs display `Cash` or `GCash`, the 13-digit `gcash_reference`, and `₱0.00` transaction fees.

- **Exit / Verification Gate:** API + Vitest tests pass; counter walk-in GCash, reversals, clearance updates, and PDF/CSV reports verified end-to-end (`npm test`, `npm run typecheck`, `npm run build`, live browser QA, `plan-verifier`, combined security/React review).

---

### Phase 4 — Printing Queue Same-Page GCash Review Panel & Staff Queue Table Polish (`feat/gcash-payments-phase-4-print-queue-ux`, Optional Fast-Track Polish)

- **Goal:** Allow Printing Staff and Librarians to verify a pending Printing GCash receipt directly inside the Printing Queue without switching to `GCash payments` (Addition 3). *Isolated in Phase 4 so Phases 1–3 ship lean first and Ethan can confirm whether same-page review is still wanted after live use.*

1. **Same-Page Printing Queue GCash Review Popup/Drawer:**
   - Expose `pending_gcash_submission_id` in `printing.repository.ts` queue rows.
   - Add a **`Review GCash`** row action on `AdminPrintingQueuePage.tsx` and `StaffPrintingQueuePage.tsx` that opens a side panel / dialog showing the student's receipt image, 13-digit reference, and **Verify & record payment** / **Return for correction** actions right inside the queue so staff can verify and click **Start printing** on the same screen.
2. **Staff Printing Queue Lumo Table Upgrade:**
   - Upgrade `StaffPrintingQueuePage.tsx` from stacked cards and yellow `#FFF200` error alerts to a Vaadin `ResponsiveTable` and semantic red `NoticeBanner` (`tone="error"`).

- **Exit / Verification Gate:** Vitest + live browser checks for `Staff` (`/staff/printing`) and `Librarian` (`/librarian/printing`) on desktop and mobile.

---

## Implementation Tracking

### Phase 1 — Database Foundation & Core GCash Record API
- [x] Write `database/supabase/092_gcash_payment_records.sql`, test against disposable Postgres, and update `.cursor/agent-protocol.md` + `docs/schema-context.md`.
- [x] Implement cross-table 13-digit GCash reference advisory lock, borrower GCash options/QR/submission endpoints, and staff/librarian verification/rejection/configuration endpoints (tests first with `node --test`).
- [x] Run Phase 1 review gates (`library-builder` → `plan-verifier` → `database-reviewer` + security review), then apply `092` to live Supabase only with Ethan's go-ahead.

### Phase 2 — Dedicated `/payments/gcash` UI, Central Verification Page & Gateway/Pay-Later Retirement
- [x] Build `<GcashReferenceInput />`, `/payments/gcash` (`GcashPaymentPage.tsx` with `SelectedFilePreview`), updated `PaymentResultPage.tsx`, simplified `<PaymentAction />`, and `UserPaymentsPage.tsx` `ResponsiveTable` (Vitest tests first).
- [x] Overhaul `AdminPaymentsPage.tsx` (`GCash payments` queue + verification dialog), upgrade `GcashAvailabilitySetup.tsx`, and add `GCash pending` badge links in the Printing Queue.
- [x] Retire Xendit webhook/routes, `localPaymentPreview` overlays across all modules, Pay Later UI/routes, and `/librarian/funds` navigation.
- [ ] Run Phase 2 verification (`npm test`, `npm run typecheck`, `npm run build`, live desktop/mobile browser QA, `plan-verifier` + combined security/React review).

### Phase 3 — Walk-In Counter GCash, Librarian Record Reversals & Reports
- [x] Add walk-in `Cash | GCash` support + 13-digit reference lock to printing, fines, and service-charges counter endpoints and dialogs (`PrintCounterPaymentDialog.tsx`, `AdminFinesPage.tsx`, `ServiceChargesPanel.tsx`).
- [x] Add Librarian-only `Reversed` payment record endpoints and UI dialogs across Fines, Printing, and Service Charges.
- [x] Update `payment-report.ts`, `live-reports.service.ts`, and PDF generators (`fines.pdf.ts`, `printing-receipt.pdf.ts`, `service-charges.receipt.ts`).
- [ ] Run Phase 3 verification (`npm test`, `npm run typecheck`, `npm run build`, live browser QA, `plan-verifier` + combined security/React review).

### Phase 4 — Printing Queue Same-Page GCash Review Panel & Staff Queue Table Polish (Optional Fast-Track Polish)
- [ ] Expose `pending_gcash_submission_id` in `printing.repository.ts` and add inline **Review GCash** drawer/dialog to `AdminPrintingQueuePage.tsx` and `StaffPrintingQueuePage.tsx`.
- [ ] Upgrade `StaffPrintingQueuePage.tsx` to Vaadin `ResponsiveTable` + semantic `NoticeBanner`.
- [ ] Run Phase 4 verification (`npm test`, `npm run typecheck`, `npm run build`, desktop/mobile Staff + Librarian browser QA).

---

## Change Log

| Date | Change |
| --- | --- |
| 2026-12-07 | Drafted main overhaul plan (`Status: planned`) for record-only Cash + dedicated GCash payment UI, retiring Xendit/Library Funds/Pay Later, and adding owner-selected enhancements 1, 3, 4, and 5 (excluding multi-fine batch GCash). |
| 2026-12-08 | Reorganized the overhaul plan into **4 sequential, independently shippable phases** (Phase 1: DB migration `092` & core GCash API; Phase 2: `/payments/gcash` UI, central `GCash payments` verification page, and Xendit/Library Funds/Pay-Later retirement; Phase 3: walk-in counter `Cash | GCash`, Librarian reversals, and reports/PDFs; Phase 4: optional same-page Printing Queue GCash review popup & `StaffPrintingQueuePage` table upgrade). Status remains `planned`. |
| 2026-12-08 | Implemented Phase 1 on `feat/gcash-payments-phase-1-backend`: added `database/supabase/092_gcash_payment_records.sql`, cross-table 13-digit GCash reference lock (`gcash-reference.ts`), receiver config + QR upload (`gcash-availability.ts`), core GCash submission/verification/rejection service (`gcash-records.service.ts`), unified `transactions.service.ts` inclusion, and routes (`payments.routes.ts`), verified with PGlite and supertest. Applied `092_gcash_payment_records.sql` (28 statements) cleanly to live Supabase with Ethan's go-ahead (updated to support databases with or without `040` columns). Phase 1 complete; status remains `inprogress` pending Phases 2–4. |
| 2026-12-08 | Implemented Phase 2 on `feat/gcash-payments-phase-2-core-ui`: built `<GcashReferenceInput />`, `/payments/gcash` (`GcashPaymentPage.tsx` + `/payments/wallet` redirect), overhauled `PaymentResultPage.tsx`, `<PaymentAction />`, `UserPaymentsPage.tsx` (`ResponsiveTable`), `AdminPaymentsPage.tsx`, and `GcashAvailabilitySetup.tsx`; added `GCash pending` badge link in `AdminPrintingQueuePage.tsx`; retired Xendit webhook, `localPaymentPreview` runtime overlays, `/librarian/funds` navigation, and Printing Pay Later routes/UI. Verified with Vitest (18/18), API payment tests, `npm run typecheck`, and `npm run build`; live browser QA remains pending. |
| 2026-12-08 | Implemented Phase 3 on `feat/gcash-payments-phase-3-counter-and-reversals`: added walk-in `Cash | GCash` + 13-digit reference advisory lock to Printing, Fines (single-bill GCash enforced), and Service Charges counter endpoints and dialogs (`PrintCounterPaymentDialog.tsx`, `AdminFinesPage.tsx`, `ServiceChargesPanel.tsx`); added Librarian-only receipt reversal endpoints and dialogs across Printing (`job_status = 'Completed'` blocked), Fines, Service Charges, and `AdminPaymentsPage.tsx`; updated `fines.pdf.ts`, `printing-receipt.pdf.ts`, `service-charges.receipt.ts`, and `payment-report.ts` for `Cash`/`GCash`, 13-digit references, and `PHP 0.00` fees. Verified with API/PGlite tests (17/17), Vitest, `npm run typecheck`, and `npm run build`; live browser QA remains pending. |
