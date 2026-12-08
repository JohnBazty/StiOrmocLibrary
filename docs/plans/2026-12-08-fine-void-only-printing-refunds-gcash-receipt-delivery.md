# Fine Void-Only Policy, Lost-Book Maintenance, Printing Refund Workflow & Admin GCash Proof Receipt Delivery

- **Date created:** 2026-12-08
- **Date last updated:** 2026-12-08
- **Status:** `inprogress`
- **Delivery model:** 4 sequential, independently shippable phases (one branch/PR per phase, TDD tests first, live Supabase migration only with Ethan's explicit go-ahead)
- **Migrations tracker (per `.cursor/agent-protocol.md`):** Latest applied migration is `092_gcash_payment_records.sql` (2026-12-08); next available number is **`093`** (`093_printing_refunds_receipt_delivery_and_lost_book_rules.sql` in Phase 2).
- **Skills applied in planning:** `claude-writing-plans`, `claude-database-architect`, `claude-api-security-best-practices`, `sti-vaadin-design-system`, and `sti-ux-qa-critic`.

**Goal:** Remove fine waivers so Fine Management supports **Void only** (while keeping partial payments in the payment dialog and preserving historical waived rows), add a Librarian **Lost-Book Rules Maintenance** screen in Library setup (controlling Replace Copy vs. Pay Original Price, optional replacement deadline, and borrower instructions), introduce a carefully controlled record-only **Printing Refund** workflow (Cash or GCash with proof), and allow **Librarians/Staff to send official payment & refund proof receipts** directly to students and faculty.

**Architecture:** Modular-monolith REST API (`apps/api`, Node.js + Express + TypeScript) backed by Supabase Postgres (`public` schema only) and private `payment-proofs/` object storage, paired with the React + Vite + Tailwind + Vaadin Lumo-styled web app (`apps/web`). No automated payment gateway is introduced; all money movements remain auditable record-only ledger entries.

**Tech Stack:** PostgreSQL (Supabase + PGlite for disposable tests), `pg`, `node --test`, `supertest`, `@napi-rs/canvas`, `pdfkit`, `nodemailer` (`school-email.sender.ts`), React, TypeScript, Tailwind CSS v4, Vitest + Testing Library.

---

## Why

1. **Fine Management policy alignment (Void only, no Waiver):**
   - Today, `apps/web/src/features/fines/AdminFinesPage.tsx` and `apps/api/src/modules/fines/fines.validation.ts` expose `Waiver`, `Reduction (partial payment)`, and `Void` inside the fine adjustment dialog.
   - Owner policy requires **no Waiver option** in Fine Management — only **Void** (for cancelling an erroneous or invalid fine with a mandatory audit reason). Partial payments already belong in the **Receive payment** dialog (`Cash | GCash`). Removing Waiver prevents informal fee forgiveness while preserving historical `Waived` records in Postgres so older student accounts stay intact.
2. **Safe, auditable Printing Refunds (record-only Cash & GCash):**
   - With Xendit retired in favor of record-only Cash and GCash payments, a student or faculty member who already paid for a print job that has not been printed (or that failed due to printer malfunction/defect) needs a clear, mistake-proof refund process distinct from clerical receipt reversal.
   - Without an explicit refund workflow and print-job hold, staff could accidentally print a cancelled/refund-requested document, issue a duplicate refund, or lose track of net printing revenue vs. returned money.
3. **Verifiable Proof Receipts Sent by Admin/Staff After GCash Payment (and Refund):**
   - After verifying a GCash payment (or completing a GCash printing refund), students and faculty expect clear proof from the library that their payment or refund is finalized.
   - Giving Librarians (and Staff for Printing) an explicit **Send receipt to user** action — supporting both in-app receipt delivery (with official PDF + optional uploaded proof screenshot) and optional institutional email delivery — provides undeniable proof and a complete delivery audit log.
4. **Configurable Lost-Book Rules Maintenance in Library Setup:**
   - The system already supports replacing a lost copy (`Awaiting Replacement` → `Replaced`, migration `082`) or paying the original book price (`Book Price`), but those rules are currently hardcoded with no maintenance screen.
   - Adding a **Lost-book rules** maintenance panel in **Library setup** (`/librarian/maintenance`) lets the Librarian configure which settlement options are enabled (Replace copy and/or Pay original price — at least one required), set an optional replacement deadline (days), control supplier-quotation fallback when a legacy book has no saved price, and publish clear borrower instructions with a full versioned audit log.

---

## Policy Decisions & Clear Boundaries

### 1. Reversal vs. Printing Refund (Plain-Language Distinction for Non-Technical Staff)

| Scenario | Correct Action | What Happens to Money & Print Job |
| --- | --- | --- |
| Staff typed the wrong request/fine or wrong 13-digit GCash ref when recording | **Reverse Payment Record** (Librarian only, Phase 3 of GCash overhaul) | Clerical fix. Marks receipt `Reversed`, frees the 13-digit ref, reopens unpaid balance. Print job stays unpaid. |
| Borrower actually paid for printing and needs their money returned (before printing starts, or printer error) | **Printing Refund** (this plan) | Real money returned via Counter Cash or Manual GCash transfer. Holds & cancels the print job, keeps original receipt intact, records a `print_payment_refunds` entry, deducts from net printing revenue, and sends Refund Proof Receipt to the user. |

### 2. Fine Management: Void Only (Historical Data Preserved)

- **Allowed non-payment fine action:** **`Void`** only (cancels 100% of the remaining unpaid fine balance with a mandatory audit reason of `10–500` characters; creates zero payment receipt; refreshes `clearance_statuses`; notifies the borrower).
- **Disallowed action:** **`Waiver`** is removed from UI and rejected on `POST /api/v1/admin/fines/:fineId/adjustments` with `422 FINE_WAIVER_DISABLED`.
- **Partial payments:** Continue exclusively through **Receive payment** (`POST /api/v1/admin/fines/payments`, supporting `Cash` partial/full and `GCash` single-bill payment), not inside the Void dialog.
- **Backward safety:** Never delete or rewrite existing `'Waived'` rows in `fines` or `'Waiver'` rows in `fine_adjustments`. `recomputeFineStatus()` and `clearance.service.ts` continue treating historical `'Waived'` rows as settled.

### 3. Printing Refund Guardrails (Preventing Every Financial & Operational Edge Case)

- **Who can initiate:**
  - **Borrower (`Student` / `Faculty`):** May request a refund **only when `job_status = 'Pending'`** (printing has not started yet) and `net_paid > 0`. Once Staff clicks **Start printing**, self-service refund is disabled with plain-language guidance (*"Printing has already started. Speak with the Librarian at the counter if there was an issue with your printout."*).
  - **Librarian (`library.manage`):** May initiate a refund on `Pending`, `Printing`, or `Ready for Pickup` for documented operational exceptions (e.g., printer malfunction, ink/paper defect, unrecoverable jam, duplicate payment).
  - **Hard block:** Refunds are **never allowed** once `job_status = 'Completed'` (claimed/picked up) or when `net_paid <= 0`.
- **Who can approve, reject, and complete:** **Librarian only (`library.manage`)**. `Staff` sees a clear amber **`Refund requested — do not print`** badge in the Printing Queue and is server-blocked (`409 PRINT_REFUND_HOLD`) from starting a print job that has an active or completed refund.
- **Strict State Machine:**
  ```text
  Requested ──(Borrower cancels)──────────────► Cancelled  (print hold released)
      │
      ├──(Librarian rejects, reason >= 10)────► Rejected   (print hold released; borrower notified)
      │
      └──(Librarian approves)─────────────────► Approved   (job remains held; awaits cash handoff or GCash return)
                                                    │
           (Librarian confirms Cash handoff OR      ▼
            13-digit GCash ref + proof screenshot) ► Completed
                                                    • Cancels print job (job_status = 'Cancelled', reason = 'Refunded')
                                                    • Updates print_requests.payment_status = 'Refunded'
                                                    • Preserves original print_payment_receipts rows untouched
                                                    • Generates official Refund Record # (RF-YYYYMMDD-XXXXXX) + PDF
                                                    • Delivers proof receipt to borrower (in-app + optional email)
  ```
- **Single-step counter shortcut for Librarian-initiated refunds:** When a Librarian initiates a refund at the counter and has already handed back Cash or sent GCash, a **"Record completed refund now"** mode executes `Requested → Approved → Completed` in one atomic transaction (still writing all audit events) to minimize clicks for non-technical staff.
- **Refund amount rule (recommended default):** Full refund of the `net_paid` amount on that print request (`amount_php = issued_paid - prior_completed_refunds`) to avoid partial-sheet disputes. *(Confirm with Ethan before implementation if partial printing refunds are ever needed.)*
- **Payout proof rules:**
  - **Cash refund (`refund_method = 'Cash'`):** Librarian verifies borrower School ID at counter, enters optional counter handoff note, and confirms cash returned.
  - **GCash refund (`refund_method = 'GCash'`):** Requires destination `recipient_gcash_name` (1–120 chars) and `recipient_gcash_mobile` (`^09[0-9]{9}$`, masked as `09•• ••• 4567` in list tables). To mark `Completed`, the Librarian **must** enter the **13-digit `gcash_refund_reference`** (locked via `pg_advisory_xact_lock('gcash-refund-ref:' || ref)` + unique DB index) AND upload the **GCash refund receipt screenshot** (`SelectedFilePreview`, PNG/JPEG `<= 3 MB`, normalized via `normalizePaymentProof` into private `payment-proofs/` storage).
- **Concurrency & Anti-Double-Refund Locks:**
  - Lock `print_requests` row `FOR UPDATE` before checking `job_status`, computing `net_paid`, or inserting/updating `print_payment_refunds`.
  - Partial unique index guarantees at most **one** open (`Requested` or `Approved`) refund per `print_request_id`.
  - `printing.service.ts -> updateStatus('Printing')` checks under the same `print_requests FOR UPDATE` lock that no `Requested`, `Approved`, or `Completed` refund exists.
- **Financial Reports Integrity:**
  - Original `print_payment_receipts` rows are **never deleted**.
  - Printing revenue reports (`printing.repository.ts`, `payment-report.ts`, `live-reports.service.ts`) display **Gross Printing Collections**, **Completed Printing Refunds**, and **Net Printing Revenue** (`gross - refunds`).

### 4. Admin/Staff Proof Receipt Delivery (After GCash Payment or Refund Is Done)

- **Supported receipt sources:**
  - `Printing` (`print_payment_receipts`, `receipt_status = 'Issued'`) — sendable by **Librarian** and **Staff**.
  - `Fine` / `LostBook` (`fine_payment_receipts`, `receipt_status = 'Issued'`) — sendable by **Librarian** only.
  - `ServiceCharge` (`library_service_cash_payments`, `receipt_status = 'Issued'`) — sendable by **Librarian** only.
  - `PrintingRefund` (`print_payment_refunds`, `refund_status = 'Completed'`) — sendable by **Librarian** only.
- **Two seamless delivery points:**
  1. **Checked-by-default option during verification/completion:** When verifying a GCash payment (`AdminPaymentsPage` / `PrintGcashReviewDialog`) or completing a Printing Refund, staff can keep **"Send proof receipt to user"** checked (with optional email checkbox) so delivery happens immediately without a second dialog.
  2. **Explicit "Send receipt" / "Resend receipt" action anytime:** Available on any verified/issued GCash record and completed printing refund, opening a clean `LumoDialog` where the admin can:
     - Review borrower name, school ID, official record number, amount, and 13-digit GCash reference.
     - Optionally upload a **staff confirmation screenshot** (`SelectedFilePreview`, PNG/JPEG `<= 3 MB`, normalized via `normalizePaymentProof` into private `payment-proofs/` storage — useful when the admin wants to attach a screenshot from the library's GCash phone as extra proof).
     - Add an optional plain-language message (up to 500 chars).
     - Choose delivery channel: **In-App Proof Inbox & Notification** (always guaranteed) and optionally **School Email** (via `school-email.sender.ts`, disabled with a clear status note if email env vars are not configured — Gate 3 zero dead-end).
- **Where the borrower sees proof:**
  - **Important in-app notification** linking directly to the receipt view (`/payments/result?submission=<uuid>` or `/student/transactions` / `/faculty/transactions`).
  - **Transactions (`UserPaymentsPage.tsx`) & Printing (`StudentPrintingPage.tsx`):** Shows a **`Proof receipt sent`** indicator with one-click **View proof & download PDF** modal (displays the admin's message, official receipt metadata, downloadable official PDF, and any staff-attached proof screenshot streamed with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`).
  - **School email (when selected & configured):** Sends a clean institutional email summarizing the verified record number, amount, 13-digit GCash ref, and PDF attachment (where supported by `nodemailer`/Resend/Graph; falls back gracefully to plain-text receipt details + portal link without failing the in-app delivery!).

### 5. Lost-Book Maintenance Policy & Guardrails

- **Singleton configuration (`lost_book_settings`) + append-only audit (`lost_book_setting_events`):**
  - `allow_replace_copy` (`BOOLEAN DEFAULT TRUE`) and `allow_pay_book_price` (`BOOLEAN DEFAULT TRUE`), enforced by DB constraint `CHECK (allow_replace_copy OR allow_pay_book_price)` so the library can never accidentally disable both options.
  - `require_same_title_edition` (`BOOLEAN DEFAULT TRUE`) — states whether the replacement copy must match the lost book's title/edition (or Librarian-approved equivalent).
  - `replacement_deadline_days` (`INTEGER NULL CHECK (replacement_deadline_days IS NULL OR replacement_deadline_days BETWEEN 1 AND 90)`) — optional number of days after confirmation to submit a physical replacement copy before Clearance highlights an overdue-replacement reminder.
  - `allow_supplier_quotation_fallback` (`BOOLEAN DEFAULT TRUE`) — controls whether legacy books without a `purchase_price` fall back to a Librarian-entered supplier quotation (`Quoted`).
  - `borrower_instructions` (`TEXT NULL`, max 1000 chars) — plain-language guidance shown to students/faculty when viewing Clearance or reporting a lost book.
- **Forward-only enforcement:** Updating lost-book rules applies only to **new** lost-book confirmations in `clearance.service.ts`. Already-confirmed reports keep their recorded resolution (`Awaiting Replacement` or `Book Price`) so in-flight cases are never broken.
- **Optimistic locking & audit reason:** Follows the exact pattern of `gcash_payment_settings` (`version` check on `PUT`, mandatory `reason` of `3–1000` characters logged in `lost_book_setting_events`).
- **Role access:** Only **Librarian (`library.manage`)** may edit Lost-book rules. Borrowers have a read-only policy endpoint (`GET /api/v1/clearance/lost-book-policy`) so they see the live library rules before filing a report.

---

## Database Migration Plan (`database/supabase/093_printing_refunds_receipt_delivery_and_lost_book_rules.sql`)

> **Safety rules:** Additive migration only. Preserve all applied migrations (`001`–`092`) byte-for-byte. Target `public` schema only (never `sti_ilms_rea`). Apply to live Supabase only after Ethan's explicit go-ahead.

### Table 1: `print_payment_refunds`

```sql
CREATE TABLE IF NOT EXISTS print_payment_refunds (
  refund_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_number VARCHAR(32) UNIQUE,
  request_id BIGINT NOT NULL REFERENCES print_requests(request_id),
  user_id BIGINT NOT NULL REFERENCES users(user_id),
  requested_by_account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  initiated_by TEXT NOT NULL CHECK (initiated_by IN ('Borrower', 'Librarian')),
  refund_method TEXT NOT NULL CHECK (refund_method IN ('Cash', 'GCash')),
  refund_amount_php NUMERIC(10,2) NOT NULL CHECK (refund_amount_php > 0),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 10 AND 1000),
  recipient_gcash_name VARCHAR(120),
  recipient_gcash_mobile VARCHAR(11) CHECK (recipient_gcash_mobile IS NULL OR recipient_gcash_mobile ~ '^09[0-9]{9}$'),
  refund_status TEXT NOT NULL DEFAULT 'Requested'
    CHECK (refund_status IN ('Requested', 'Approved', 'Completed', 'Rejected', 'Cancelled')),
  reviewed_by_user_id BIGINT REFERENCES users(user_id),
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  completed_by_user_id BIGINT REFERENCES users(user_id),
  completed_at TIMESTAMPTZ,
  completion_note TEXT,
  gcash_refund_reference CHAR(13) CHECK (gcash_refund_reference IS NULL OR gcash_refund_reference ~ '^[0-9]{13}$'),
  proof_storage_key TEXT UNIQUE,
  proof_mime_type TEXT CHECK (proof_mime_type IS NULL OR proof_mime_type IN ('image/png', 'image/jpeg')),
  proof_byte_size INTEGER CHECK (proof_byte_size IS NULL OR (proof_byte_size > 0 AND proof_byte_size <= 3145728)),
  proof_sha256 CHAR(64) CHECK (proof_sha256 IS NULL OR proof_sha256 ~ '^[a-f0-9]{64}$'),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  request_key UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    refund_method = 'Cash'
    OR (recipient_gcash_name IS NOT NULL AND length(trim(recipient_gcash_name)) BETWEEN 1 AND 120
        AND recipient_gcash_mobile IS NOT NULL)
  ),
  CHECK (
    (refund_status IN ('Requested', 'Cancelled') AND completed_by_user_id IS NULL AND completed_at IS NULL)
    OR (refund_status = 'Approved' AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL
        AND completed_by_user_id IS NULL AND completed_at IS NULL)
    OR (refund_status = 'Rejected' AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL
        AND review_note IS NOT NULL AND length(trim(review_note)) BETWEEN 10 AND 1000
        AND completed_by_user_id IS NULL AND completed_at IS NULL)
    OR (refund_status = 'Completed' AND completed_by_user_id IS NOT NULL AND completed_at IS NOT NULL
        AND refund_number IS NOT NULL
        AND (refund_method = 'Cash' OR (gcash_refund_reference IS NOT NULL AND proof_storage_key IS NOT NULL)))
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS print_refund_retry_key
  ON print_payment_refunds(requested_by_account_id, request_key);
CREATE UNIQUE INDEX IF NOT EXISTS print_refund_one_open_per_request
  ON print_payment_refunds(request_id)
  WHERE refund_status IN ('Requested', 'Approved');
CREATE UNIQUE INDEX IF NOT EXISTS print_refund_completed_gcash_ref
  ON print_payment_refunds(gcash_refund_reference)
  WHERE refund_status = 'Completed' AND gcash_refund_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS print_refund_queue_idx
  ON print_payment_refunds(refund_status, created_at DESC);
CREATE INDEX IF NOT EXISTS print_refund_user_idx
  ON print_payment_refunds(user_id, created_at DESC);
```

### Table 2: `print_payment_refund_events`

```sql
CREATE TABLE IF NOT EXISTS print_payment_refund_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  refund_id UUID NOT NULL REFERENCES print_payment_refunds(refund_id),
  actor_account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  event_type TEXT NOT NULL CHECK (event_type IN ('Requested', 'Cancelled', 'Approved', 'Rejected', 'Completed', 'ReceiptSent')),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS print_refund_event_history
  ON print_payment_refund_events(refund_id, event_id);
```

### Table 3: `payment_receipt_deliveries`

```sql
CREATE TABLE IF NOT EXISTS payment_receipt_deliveries (
  delivery_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_kind TEXT NOT NULL CHECK (receipt_kind IN ('Printing', 'Fine', 'ServiceCharge', 'PrintingRefund')),
  print_receipt_id BIGINT REFERENCES print_payment_receipts(print_receipt_id),
  fine_payment_receipt_id BIGINT REFERENCES fine_payment_receipts(fine_payment_receipt_id),
  service_payment_id BIGINT REFERENCES library_service_cash_payments(service_payment_id),
  print_refund_id UUID REFERENCES print_payment_refunds(refund_id),
  recipient_user_id BIGINT NOT NULL REFERENCES users(user_id),
  sent_by_user_id BIGINT NOT NULL REFERENCES users(user_id),
  sent_by_account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  delivery_channel TEXT NOT NULL CHECK (delivery_channel IN ('InApp', 'Email', 'Both')),
  email_status TEXT NOT NULL DEFAULT 'NotRequested' CHECK (email_status IN ('NotRequested', 'Sent', 'Failed')),
  email_error_code TEXT,
  message_note TEXT CHECK (message_note IS NULL OR length(trim(message_note)) <= 500),
  proof_storage_key TEXT UNIQUE,
  proof_mime_type TEXT CHECK (proof_mime_type IS NULL OR proof_mime_type IN ('image/png', 'image/jpeg')),
  proof_byte_size INTEGER CHECK (proof_byte_size IS NULL OR (proof_byte_size > 0 AND proof_byte_size <= 3145728)),
  proof_sha256 CHAR(64) CHECK (proof_sha256 IS NULL OR proof_sha256 ~ '^[a-f0-9]{64}$'),
  request_key UUID NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (num_nonnulls(print_receipt_id, fine_payment_receipt_id, service_payment_id, print_refund_id) = 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS receipt_delivery_retry_key
  ON payment_receipt_deliveries(sent_by_account_id, request_key);
CREATE INDEX IF NOT EXISTS receipt_delivery_recipient_idx
  ON payment_receipt_deliveries(recipient_user_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS receipt_delivery_print_idx
  ON payment_receipt_deliveries(print_receipt_id, sent_at DESC) WHERE print_receipt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS receipt_delivery_fine_idx
  ON payment_receipt_deliveries(fine_payment_receipt_id, sent_at DESC) WHERE fine_payment_receipt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS receipt_delivery_service_idx
  ON payment_receipt_deliveries(service_payment_id, sent_at DESC) WHERE service_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS receipt_delivery_refund_idx
  ON payment_receipt_deliveries(print_refund_id, sent_at DESC) WHERE print_refund_id IS NOT NULL;
```

### Table 4: `lost_book_settings` & `lost_book_setting_events`

```sql
CREATE TABLE IF NOT EXISTS lost_book_settings (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  allow_replace_copy BOOLEAN NOT NULL DEFAULT TRUE,
  allow_pay_book_price BOOLEAN NOT NULL DEFAULT TRUE,
  require_same_title_edition BOOLEAN NOT NULL DEFAULT TRUE,
  replacement_deadline_days INTEGER CHECK (replacement_deadline_days IS NULL OR replacement_deadline_days BETWEEN 1 AND 90),
  allow_supplier_quotation_fallback BOOLEAN NOT NULL DEFAULT TRUE,
  borrower_instructions TEXT CHECK (borrower_instructions IS NULL OR length(trim(borrower_instructions)) <= 1000),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by_user_id BIGINT REFERENCES users(user_id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (allow_replace_copy OR allow_pay_book_price)
);

INSERT INTO lost_book_settings(singleton) VALUES (TRUE) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS lost_book_setting_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  version BIGINT NOT NULL UNIQUE CHECK (version > 0),
  snapshot JSONB NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 1000),
  actor_user_id BIGINT NOT NULL REFERENCES users(user_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE print_payment_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE print_payment_refund_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_receipt_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE lost_book_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE lost_book_setting_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON print_payment_refunds, print_payment_refund_events, payment_receipt_deliveries,
  lost_book_settings, lost_book_setting_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE print_payment_refund_events_event_id_seq, lost_book_setting_events_event_id_seq FROM PUBLIC, anon, authenticated;
```

---

## How — 4-Phase Delivery Plan (Bite-Sized TDD Tasks)

### Phase 1 — Fine Management: Remove Waiver, Void Only (`feat/fines-void-only`)
*Zero database migrations required. Fast, isolated, immediately testable.*

1. **Task 1.1 — Backend Validation & Service Guard (TDD):**
   - **Files:** `apps/api/src/modules/fines/fines.validation.ts`, `apps/api/src/modules/fines/fines.validation.test.ts`, `apps/api/src/modules/fines/fines.service.ts`
   - Write failing tests confirming `validateAdjustment({ type: 'Waiver', reason: '...' })` and `type: 'Reduction'` throw `HttpError(422, 'FINE_WAIVER_DISABLED', ...)` while `validateAdjustment({ type: 'Void', reason: 'Duplicate fine assessed in error' })` succeeds.
   - Update `validateAdjustment()` to allow **only `'Void'`** (mandatory reason `10–500` chars; `amount` always resolved server-side to the full remaining unpaid balance).
   - Keep `recomputeFineStatus()` and read paths 100% compatible with legacy `'Waived'` fines and historical `'Waiver'` rows in `fine_adjustments`.
   - Run: `node --test apps/api/src/modules/fines/fines.validation.test.ts apps/api/src/modules/fines/fines.service.test.ts`.
2. **Task 1.2 — Fine Management UI & Audit PDF Copy (TDD, governed by `sti-vaadin-design-system` & `sti-ux-qa-critic`):**
   - **Files:** `apps/web/src/features/fines/AdminFinesPage.tsx`, `apps/web/src/features/fines/AdminFinesPage.test.tsx`, `apps/web/src/features/fines/fines-api.ts`, `apps/web/src/features/fines/StudentFinesPage.tsx`, `apps/api/src/modules/fines/fines.pdf.ts`
   - Update `AdminFinesPage.test.tsx` first to assert:
     - No `Waiver` option exists anywhere in the adjustment dialog.
     - Action button is **`Void fine`**, opening a dedicated **`Void this fine?`** `LumoDialog` with mandatory `>= 10` char audit reason, live character counter, and specific danger CTA **`Void fine`**.
     - Partial payments continue to work through **`Receive payment`**.
   - Update `AdminFinesPage.tsx` (remove `Waiver` and `Reduction` dropdown; replace with focused `Void fine` modal; rename `"Waived"` table column header to `"Voided"` while still displaying any legacy adjusted amount).
   - Update `StudentFinesPage.tsx` (`Voided / adjusted` wording) and `fines.pdf.ts` (`VOIDED` column header).
   - Run: `npm test -w @sti-library/web -- src/features/fines/AdminFinesPage.test.tsx src/features/fines/StudentFinesPage.test.tsx`, `npm run typecheck`, `npm run build`.

---

### Phase 2 — Printing Refunds & Proof Receipt Delivery Backend + Migration `093` (`feat/printing-refunds-and-receipt-delivery-backend`)

1. **Task 2.1 — Additive Migration `093` & PGlite Verification:**
   - **Files:** Create `database/supabase/093_printing_refunds_receipt_delivery_and_lost_book_rules.sql`, create `apps/api/src/modules/printing/printing-refunds.migration.pg.test.ts`, update `.cursor/agent-protocol.md` + `docs/schema-context.md`.
   - Write PGlite test asserting every `CHECK` constraint, single-open-refund partial unique index, unique completed `gcash_refund_reference` index, `payment_receipt_deliveries` single-source `num_nonnulls = 1`, `lost_book_settings` (`allow_replace_copy OR allow_pay_book_price`, deadline `1–90`), and RLS enabled on all 5 new tables.
   - Run: `node --test apps/api/src/modules/printing/printing-refunds.migration.pg.test.ts`.
   - *(Live Supabase apply of `093` runs only after Ethan's explicit go-ahead.)*
2. **Task 2.2 — Printing Refund Service, Print-Start Guard, PDF & Routes (TDD):**
   - **Files:**
     - Create `apps/api/src/modules/printing/printing-refunds.service.ts` + `printing-refunds.service.pg.test.ts`
     - Create `apps/api/src/modules/printing/printing-refund.pdf.ts` + `printing-refund.pdf.test.ts`
     - Create `apps/api/src/modules/printing/printing-refunds.routes.test.ts`
     - Modify `apps/api/src/modules/printing/printing.service.ts` (block `updateStatus('Printing')` with `409 PRINT_REFUND_HOLD` when an open or completed refund exists)
     - Modify `apps/api/src/modules/printing/printing.repository.ts` (expose `open_refund_id`, `open_refund_status`, `refunded_amount` in queue & ownRequests; subtract completed refunds in `revenueSummary` / `financeSummary`)
     - Modify `apps/api/src/modules/printing/printing.routes.ts`
     - Modify `apps/api/src/modules/reports/payment-report.ts` and `apps/api/src/modules/reports/live-reports.service.ts` (surface Printing Refunds and Net Printing Revenue)
   - **API Endpoints (all state-changing routes protected by CSRF + rate limit + RBAC):**
     - Borrower (`/api/v1/printing`, `Student` & `Faculty`):
       - `POST /requests/:id/refund-request` — creates `Requested` refund (only when `job_status = 'Pending'` and `net_paid > 0`; requires `refundMethod`, `reason >= 10` chars, `requestKey`; GCash requires `recipientGcashName` + `recipientGcashMobile`).
       - `POST /refunds/:refundId/cancel` — borrower cancels own `Requested` refund.
       - `GET /refunds/:refundId/pdf` & `GET /refunds/:refundId/proof-image` — owner-scoped Refund Record PDF and Librarian's GCash refund proof screenshot (`Cache-Control: private, no-store`, `nosniff`).
     - Librarian (`/api/v1/admin/printing`, `library.manage` only; `Staff` receives `403`):
       - `GET /refunds` — filterable queue (`status`, `method`, `search`, `page`).
       - `POST /requests/:id/refunds` — Librarian-initiated refund (allowed on `Pending`, `Printing`, or `Ready for Pickup`; blocked on `Completed`; supports optional atomic complete).
       - `POST /refunds/:refundId/approve` — marks `Approved`, notifies borrower.
       - `POST /refunds/:refundId/reject` — requires `reason >= 10` chars, releases print hold, notifies borrower.
       - `POST /refunds/:refundId/complete` — multipart (for GCash: `proof` PNG/JPEG `<= 3 MB` normalized via `normalizePaymentProof` + 13-digit `gcashRefundReference` locked via `pg_advisory_xact_lock`; for Cash: confirmation note); cancels print job, marks `Completed`, issues `RF-YYYYMMDD-XXXXXX`, optionally triggers receipt delivery!
       - `GET /refunds/:refundId/pdf` & `GET /refunds/:refundId/proof-image` — admin-scoped downloads.
   - Run PGlite + supertest tests and verify 100% pass.
3. **Task 2.3 — Admin Receipt Proof Delivery Service & Email Attachment Support (TDD):**
   - **Files:**
     - Create `apps/api/src/modules/payments/receipt-delivery.service.ts` + `receipt-delivery.service.pg.test.ts` + `receipt-delivery.routes.test.ts`
     - Modify `apps/api/src/modules/auth/school-email.sender.ts` (add optional `attachments?: Array<{ filename: string; content: Buffer; contentType: string }>` helper `sendSchoolReceiptEmail()` that gracefully degrades or reports `EmailNotConfigured` without failing in-app delivery)
     - Modify `apps/api/src/modules/payments/payments.routes.ts`
     - Modify `apps/api/src/modules/payments/transactions.service.ts` (include latest `receipt_delivery_id`, `receipt_sent_at`, and `has_staff_proof_image` on borrower transactions!)
   - **API Endpoints:**
     - Staff/Librarian (`/api/v1/admin/payments`, CSRF + rate limit + RBAC — `Staff` restricted strictly to `Printing` receipts, `403 STAFF_PRINTING_PAYMENTS_ONLY` otherwise):
       - `GET /receipt-deliveries/capabilities` — returns `{ emailConfigured: boolean }` for Gate 3 proactive UI.
       - `POST /receipt-deliveries` — multipart (`receiptKind`, `receiptId`, `deliveryChannel`: `'InApp' | 'Email' | 'Both'`, optional `note`, `requestKey`, optional `proof` PNG/JPEG `<= 3 MB` normalized via `normalizePaymentProof`). Validates receipt is `Issued` (or `Completed` for `PrintingRefund`), stores optional proof in private `payment-proofs/`, inserts `payment_receipt_deliveries`, inserts Important in-app notification pointing directly to the borrower's receipt view, and sends email with PDF attachment if requested and configured (recording `email_status = 'Sent' | 'Failed'` without rolling back the in-app proof delivery!).
       - `GET /receipt-deliveries?receiptKind=...&receiptId=...` — delivery history for a receipt.
     - Borrower (`/api/v1/user/payments`, `Student` & `Faculty`):
       - `GET /receipt-deliveries` — list of proof receipts delivered to the signed-in borrower.
       - `GET /receipt-deliveries/:deliveryId/proof-image` — owner-scoped private proof image stream (`Cache-Control: private, no-store`, `nosniff`).
   - Run: `node --test apps/api/src/modules/payments/receipt-delivery.*.test.ts`, `npm run typecheck`, `npm run build`.

---

### Phase 3 — Printing Refund & Proof Receipt Delivery UI (`feat/printing-refunds-and-receipt-delivery-ui`)

*Governed strictly by `sti-vaadin-design-system` (Vaadin Lumo anatomy, STI `#0b5ea2` / `#132a3f` palette, semantic Error=red / Success=green / Warning=amber / Info=blue, `tabular-nums`, `>= 44px` mobile touch targets) and `sti-ux-qa-critic` (all 7 gates).*

1. **Task 3.1 — Borrower Printing Refund Request & Proof Viewer UI (TDD):**
   - **Files:** Create `apps/web/src/features/printing/PrintRefundRequestDialog.tsx` + `.test.tsx`, modify `apps/web/src/features/printing/StudentPrintingPage.tsx`, modify `apps/web/src/features/printing/printing-api.ts`.
   - On `Pending` paid print requests, show **`Request refund`** button opening `PrintRefundRequestDialog` (choose **Cash at counter** or **GCash refund** with live 11-digit `09XXXXXXXXX` validation + required reason `>= 10` chars + plain-language explanation that the print job will pause until reviewed).
   - When a refund is `Requested` or `Approved`, display an amber status banner + **Cancel request** (while `Requested`). When `Completed`, display green **`Refund completed`** card with **Download refund record (PDF)** and **View GCash refund proof** image preview!
2. **Task 3.2 — Librarian Printing Refund Queue & Printing Queue Hold Badge (TDD):**
   - **Files:** Create `apps/web/src/features/printing/AdminPrintRefundsPanel.tsx` + `.test.tsx`, create `apps/web/src/features/printing/CompletePrintRefundDialog.tsx` + `.test.tsx`, modify `apps/web/src/features/printing/AdminPrintingQueuePage.tsx`, modify `apps/web/src/features/printing/StaffPrintingQueuePage.tsx`.
   - Add **`Refunds`** tab on `AdminPrintingQueuePage.tsx` (`ResponsiveTable`: `Requested`, `Borrower`, `Print job`, `Method`, `Amount`, `Status`, `Actions`).
   - Add **`Complete refund`** `LumoDialog`:
     - Cash: counter handoff confirmation + optional note.
     - GCash: `<GcashReferenceInput scope="admin" />` (13-digit live uniqueness check) + mandatory `SelectedFilePreview` screenshot uploader + checked-by-default **"Send refund proof receipt to user"**.
   - On both `AdminPrintingQueuePage` and `StaffPrintingQueuePage`, rows with an open refund show a high-contrast amber **`Refund requested — do not print`** badge and proactively disable the **Start printing** button (Gate 3 Layer 1).
3. **Task 3.3 — Admin "Send Proof Receipt" Dialog & Borrower Proof Viewer (TDD):**
   - **Files:** Create `apps/web/src/features/payments/SendReceiptProofDialog.tsx` + `.test.tsx`, modify `apps/web/src/features/payments/AdminPaymentsPage.tsx`, `apps/web/src/features/printing/PrintGcashReviewDialog.tsx`, `apps/web/src/features/payments/UserPaymentsPage.tsx`, `apps/web/src/features/payments/PaymentResultPage.tsx`, `apps/web/src/features/payments/payments-api.ts`.
   - Add **`Send receipt`** / **`Resend receipt`** button + **`Receipt sent`** badge on Verified GCash records in `AdminPaymentsPage.tsx` (and checked-by-default `"Send proof receipt to user"` checkbox inside the verification dialog!).
   - `SendReceiptProofDialog` includes: recipient summary, optional `SelectedFilePreview` proof image upload, optional message note, **In-App** (always on) + **School Email** toggle (proactively disabled with explanation if email sender is unconfigured), and specific CTA **`Send proof receipt`**.
   - On `UserPaymentsPage.tsx` and `PaymentResultPage.tsx`, show a **`View proof receipt`** action when a delivery exists (opens clean modal with official record details, staff message, staff proof screenshot preview if attached, and **Download PDF**).
4. **Task 3.4 — Full Verification Gate:**
   - Run `npm test -w @sti-library/api`, `npm test -w @sti-library/web`, `npm run typecheck`, `npm run build`.
   - Live browser QA on desktop & mobile (`http://localhost:5173`) across Student, Faculty, Staff, and Librarian.
   - Combined security, correctness, React, and database review before any PR or push.

---

### Phase 4 — Lost-Book Rules Maintenance (`feat/lost-book-rules-maintenance`)

1. **Task 4.1 — Lost-Book Settings Backend & Clearance Enforcement (TDD):**
   - **Files:**
     - Create `apps/api/src/modules/clearance/lost-book-settings.service.ts` + `lost-book-settings.service.pg.test.ts`
     - Modify `apps/api/src/modules/clearance/clearance.service.ts` (read `lost_book_settings` inside `reviewLost()` to enforce `allow_replace_copy` and `allow_pay_book_price`, compute optional `replacement_due_at` display when `replacement_deadline_days` is set, and optionally align unpaid `Book Price` cancel action with Void-only policy)
     - Modify `apps/api/src/modules/clearance/clearance.routes.ts` & `clearance.controller.ts`
   - **API Endpoints:**
     - `GET /api/v1/admin/clearance/lost-book-settings` (`library.manage`) — returns current `lost_book_settings` + recent `lost_book_setting_events` history.
     - `PUT /api/v1/admin/clearance/lost-book-settings` (`library.manage` + CSRF + rate limit) — validates at least one settlement option enabled, `replacement_deadline_days` (`null` or `1–90`), `borrower_instructions` (`<= 1000` chars), optimistic `version`, and `reason` (`3–1000` chars); updates `lost_book_settings` and appends a `lost_book_setting_events` row atomically.
     - `GET /api/v1/clearance/lost-book-policy` (`Student` & `Faculty`) — read-only policy summary for borrower screens.
   - Run: `node --test apps/api/src/modules/clearance/lost-book-settings.service.pg.test.ts apps/api/src/modules/clearance/clearance.service.test.ts`.
2. **Task 4.2 — Library Setup "Lost-Book Rules" Maintenance UI & Clearance Integration (TDD, `sti-vaadin-design-system` + `sti-ux-qa-critic`):**
   - **Files:**
     - Create `apps/web/src/features/clearance/LostBookRulesPanel.tsx` + `LostBookRulesPanel.test.tsx`
     - Modify `apps/web/src/features/catalog/CatalogMaintenancePage.tsx` (add **`Lost-book rules`** tab in Library setup next to `Fine rules` and `Book conditions`, plus link the static note in `AdminFinePoliciesPage.tsx` to `?tab=lost-book-rules`)
     - Modify `apps/web/src/features/clearance/AdminClearancePage.tsx` (respect `allow_replace_copy` / `allow_pay_book_price` when confirming a lost book — proactively disabling any turned-off option with a link to **Library setup → Lost-book rules**; display replacement deadline badge when configured)
     - Modify `apps/web/src/features/clearance/StudentClearancePage.tsx` (display live allowed options, deadline days, and `borrower_instructions` clearly before a student files a lost-book report)
     - Modify `apps/web/src/features/clearance/clearance-api.ts`
   - **Proactive Gate 3 UX rules:**
     - Trying to uncheck both *Allow physical copy replacement* and *Allow paying original book price* displays an immediate inline error (*"Keep at least one lost-book settlement option enabled."*) and disables Save.
     - Recent change history (`lost_book_setting_events`) renders inside a clean collapsible disclosure (`<details>`) so daily setup stays uncluttered.
   - Run: `npm test -w @sti-library/web -- src/features/clearance/LostBookRulesPanel.test.tsx`, `npm run typecheck`, `npm run build`, and live desktop/mobile browser QA.

---

## Security & Privacy Checklist (RA 10173 + `claude-api-security-best-practices`)

- **RBAC:** `Void fine`, `Approve/Reject/Complete Printing Refund`, and `Send Fine/ServiceCharge/Refund Receipt` enforce `library.manage` (Librarian only) on the server. `Staff` is restricted to `Printing` payment receipts only (`403 STAFF_PRINTING_PAYMENTS_ONLY`) and cannot start printing on refund-held jobs.
- **CSRF & Rate Limiting:** Every `POST`/`PUT`/`PATCH` endpoint uses `requireCsrfForStateChanges` and per-account rate limiting (`20/min`).
- **Private Storage & Headers:** All refund proof screenshots and admin-sent proof images are normalized through `@napi-rs/canvas` (`normalizePaymentProof`, stripping EXIF/SVG/scripts, max `3 MB`), saved in private `payment-proofs/` storage, and streamed only to the owning borrower or authorized personnel with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.
- **Data Privacy (RA 10173):** Mask borrower GCash mobile numbers in admin list views (`09•• ••• 4567`; reveal full number only inside the Librarian's payout detail view when executing the transfer). Never log mobile numbers, email addresses, or student personal data.

---

## Implementation Tracking

### Phase 1 — Fine Management: Remove Waiver, Void Only
- [x] Update `fines.validation.ts` and `fines.service.ts` to reject `Waiver` (`422 FINE_WAIVER_DISABLED`) and accept `Void` only while keeping historical `'Waived'` rows readable (tests first).
- [x] Replace `Waiver`/`Reduction` adjustment UI in `AdminFinesPage.tsx` with a dedicated `Void fine` dialog, update `StudentFinesPage.tsx` and `fines.pdf.ts` labels, and pass Vitest + typecheck + build.

### Phase 2 — Printing Refunds & Proof Receipt Delivery Backend (`093`)
- [x] Write `database/supabase/093_printing_refunds_receipt_delivery_and_lost_book_rules.sql`, verify in PGlite, and update `.cursor/agent-protocol.md` + `docs/schema-context.md`.
- [x] Implement `printing-refunds.service.ts`, print-start hold guard in `printing.service.ts`, `printing-refund.pdf.ts`, printing routes, and net revenue updates in `printing.repository.ts` / `payment-report.ts` (TDD).
- [x] Implement `receipt-delivery.service.ts`, optional PDF email helper in `school-email.sender.ts`, and admin/borrower delivery routes + `transactions.service.ts` projection (TDD).
- [x] Apply `093_printing_refunds_receipt_delivery_and_lost_book_rules.sql` to live Supabase only after Ethan's explicit go-ahead (applied 2026-12-08: 25 statements, `db:check-rls` passed).

### Phase 3 — Printing Refund & Proof Receipt Delivery UI
- [x] Build `PrintRefundRequestDialog.tsx` and borrower refund status/proof view on `StudentPrintingPage.tsx` (Vitest first).
- [x] Build `AdminPrintRefundsPanel.tsx`, `CompletePrintRefundDialog.tsx` (Cash + GCash 13-digit ref & `SelectedFilePreview`), and `Refund requested — do not print` hold badge on `AdminPrintingQueuePage.tsx` and `StaffPrintingQueuePage.tsx`.
- [x] Build `SendReceiptProofDialog.tsx`, wire **Send/Resend receipt** + auto-send toggle into `AdminPaymentsPage.tsx` and `PrintGcashReviewDialog.tsx`, and add borrower proof viewer in `UserPaymentsPage.tsx` and `PaymentResultPage.tsx`.
- [ ] Run full tests, typecheck, build, live desktop/mobile browser QA, and combined security/DB/React review.

### Phase 4 — Lost-Book Rules Maintenance
- [x] Implement `lost-book-settings.service.ts`, `GET/PUT /api/v1/admin/clearance/lost-book-settings`, `GET /api/v1/clearance/lost-book-policy`, and `clearance.service.ts` confirmation enforcement (TDD).
- [x] Build `LostBookRulesPanel.tsx`, mount **`Lost-book rules`** tab in `CatalogMaintenancePage.tsx`, and wire policy guards/instructions into `AdminClearancePage.tsx` and `StudentClearancePage.tsx` (Vitest first).
- [ ] Run live desktop/mobile browser QA across Student, Faculty, Staff, and Librarian after applying migration `093` (unit/integration tests, typecheck, and build passed).

---

## Open Questions for Ethan (Confirm Before Starting Implementation)

1. **Printing Refund Amount:** Should Printing Refunds always refund **100% of the paid amount** (recommended — simple and avoids partial-sheet disputes), or should Librarians also be allowed to enter a partial refund amount if only some pages printed badly?
2. **Email Receipt Attachment:** When the Librarian/Staff clicks **Send receipt to user**, should **In-App + School Email** both be enabled by default when email is configured, or **In-App only** by default with an optional email checkbox?
3. **Unpaid Lost-Book `Waive` Button in Clearance (`AdminClearancePage.tsx`):** Right now, Clearance still has a Librarian **`Waive`** action for unpaid lost-book charges (separate from Fine Management). Should we also convert/rename that unpaid lost-book action to **`Void`** for full policy consistency across the app, or keep lost-book clearance actions separate from Fine Management?

---

## Change Log

| Date | Change |
| --- | --- |
| 2026-12-08 | Drafted initial implementation plan (`Status: planned`, no code changes) covering: (1) removing Fine Waivers so Fine Management is Void-only while preserving historical waived rows, (2) a full record-only Printing Refund workflow (Cash & GCash with proof + print-job hold + net revenue accounting), and (3) Admin/Staff proof receipt delivery to users (in-app + optional school email + optional proof screenshot) backed by migration `093_printing_refunds_and_receipt_delivery.sql`. |
| 2026-12-08 | Expanded the plan with **Phase 4 — Lost-Book Rules Maintenance** (Librarian **Lost-book rules** tab in **Library setup** `/librarian/maintenance`, live policy enforcement in `clearance.service.ts` / `AdminClearancePage.tsx`, borrower guidance in `StudentClearancePage.tsx`, and `lost_book_settings` / `lost_book_setting_events` added to migration `093_printing_refunds_receipt_delivery_and_lost_book_rules.sql`). Added Open Question #3 on aligning the unpaid lost-book `Waive` action in Clearance. |
| 2026-12-08 | Implemented **Phase 1 — Fine Management: Remove Waiver, Void Only** on branch `feat/fines-void-only` (`Status: inprogress`). Rejected `Waiver` and `Reduction` in `fines.validation.ts` (`422 FINE_WAIVER_DISABLED`), enforced server-side full-balance voiding in `fines.service.ts` while keeping historical `Waived` records readable, replaced the adjustment dropdown in `AdminFinesPage.tsx` with a dedicated `Void this fine?` dialog (`Receive payment` + `Void fine` row actions, `Voided` column header), and updated `StudentFinesPage.tsx` (`Voided / adjusted`) and `fines.pdf.ts` (`VOIDED` column/summary). |
| 2026-12-08 | Implemented **Phase 2 — Printing Refunds & Proof Receipt Delivery Backend + Migration `093`** on branch `feat/printing-refunds-and-receipt-delivery-backend` (`Status: inprogress`). Added `database/supabase/093_printing_refunds_receipt_delivery_and_lost_book_rules.sql` (verified in PGlite, pending Ethan's go-ahead before live Supabase apply), `printing-refunds.service.ts`, `printing-refund.pdf.ts`, `PRINT_REFUND_HOLD` print-start guard in `printing.service.ts`, net printing revenue deductions in `printing.repository.ts` / `payment-report.ts` / `live-reports.service.ts`, `receipt-delivery.service.ts`, `sendSchoolReceiptEmail()` in `school-email.sender.ts`, borrower/admin routes, and `transactions.service.ts` delivery projection. |
| 2026-12-08 | Implemented **Phase 3 — Printing Refund & Proof Receipt Delivery UI** on branch `feat/printing-refunds-and-receipt-delivery-ui` (`Status: inprogress`). Added `PrintRefundRequestDialog.tsx`, `CompletePrintRefundDialog.tsx`, `AdminPrintRefundsPanel.tsx`, `SendReceiptProofDialog.tsx`, `Refunds` tab + `Refund requested — do not print` hold badges on `AdminPrintingQueuePage.tsx` and `StaffPrintingQueuePage.tsx`, borrower refund status/proof viewer on `StudentPrintingPage.tsx`, auto-send + **Send/Resend receipt** in `AdminPaymentsPage.tsx` and `PrintGcashReviewDialog.tsx`, and **View proof receipt** modals on `UserPaymentsPage.tsx` and `PaymentResultPage.tsx`. |
| 2026-12-08 | Implemented **Phase 4 — Lost-Book Rules Maintenance** on branch `feat/lost-book-rules-maintenance` (`Status: inprogress` pending live Supabase apply of `093` and live browser QA). Added `lost-book-settings.service.ts`, `GET/PUT /api/v1/admin/clearance/lost-book-settings`, `GET /api/v1/clearance/lost-book-policy`, live confirmation enforcement & replacement deadline projection in `clearance.service.ts`, `LostBookRulesPanel.tsx`, **`Lost-book rules`** tab in `CatalogMaintenancePage.tsx` + link from `AdminFinePoliciesPage.tsx`, proactive disabled options in `ConfirmLossDialog.tsx`/`AdminClearancePage.tsx`, and live borrower rules card in `StudentClearancePage.tsx`. |
| 2026-12-08 | Applied `093_printing_refunds_receipt_delivery_and_lost_book_rules.sql` to live Supabase (`public` schema, 25 statements) with Ethan's go-ahead; verified `npm run db:check-rls -w @sti-library/api` passed across every `public` table, and updated `.cursor/agent-protocol.md` + `docs/schema-context.md` (latest applied `093`, next unused `094`). |
