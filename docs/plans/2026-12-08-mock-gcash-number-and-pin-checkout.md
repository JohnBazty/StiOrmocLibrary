# Mock GCash Checkout, Generated Receipts & Admin Mock Refund Payouts

## Why

Right now, `/payments/gcash` requires borrowers to leave the app, make an external transfer, type a 13-digit GCash reference number, and upload a screenshot manually; similarly, completing a GCash printing refund requires the Librarian to transfer externally and upload a screenshot.

For local demos, QA, and capstone defense walkthroughs, Ethan wants a complete **two-way Mock GCash experience** built directly on **Supabase Postgres** (no Xendit, no virtual JSON preview credits):

1. **Borrower Mock GCash Pay + Receipt Generation + Send to Admin:** A Student or Faculty member pays any eligible bill (Printing, Fine, Lost-Book, Service Charge) on `/payments/gcash` by entering a mock Philippine mobile number (`09XXXXXXXXX`) and a 4-digit mock PIN. The server generates a downloadable **Mock GCash Receipt (PNG)** with a unique 13-digit reference number, and the borrower can **download the PNG receipt** and **send it to the Admin / Library Staff** for verification (or auto-settle if instant mode is toggled on).
2. **Librarian (Admin) Mock GCash Refund Pay + Send Receipt to User:** When completing an approved GCash printing refund in **Admin Printing Queue → Refunds**, the Librarian can **mock-pay the refund in GCash** using a mock mobile number + 4-digit mock PIN. The server generates a **Mock GCash Refund Receipt (PNG)** with a unique 13-digit reference number, marks the refund `Completed`, lets the Librarian download it, and **automatically sends the receipt to the borrower** (in-app + optional school email).

| Field | Value |
| --- | --- |
| **Date created** | 2026-12-08 |
| **Date last updated** | 2026-12-08 |
| **Status** | `inprogress` |
| **Migration planned** | `094_mock_gcash_checkout_mode.sql` (next unused after applied `093`) |
| **Target branch** | `feat/mock-gcash-number-pin-checkout` (from current unified branch once approved) |

---

## Non-Negotiable Safety, Privacy & Financial Rules

1. **Clearly labeled Mock / Practice GCash:** Every checkout screen and every generated PNG receipt carries a visible **`MOCK GCASH — PRACTICE ONLY`** label and warns users never to enter a real GCash MPIN.
2. **Never store or log PINs:** The 4-digit mock PIN is validated strictly in memory, cleared from React state immediately on submit/error/back, and is **never** written to Postgres, logs, audit tables, error payloads, or receipt images.
3. **Server-authoritative amounts & idempotency:** The client never controls the amount. The server locks the bill or refund row (`FOR UPDATE`), calculates the exact unpaid bill balance (respecting full-payment rules and ₱0.00 fee) or exact refundable printing amount, and enforces UUID `requestKey` idempotency.
4. **RBAC, CSRF & Rate Limiting:**
   - Borrower mock pay & send-to-admin: `requireJwtRoles('Student', 'Faculty')` + `requireCsrfForStateChanges` + `10/min` per-account rate limit.
   - Librarian mock refund payout: `requireLibraryPermission('library.manage')` (`Staff` receives `403`) + `requireCsrfForStateChanges` + `10/min` per-account rate limit.
5. **Private Storage & Headers:** Generated Mock GCash Receipt PNGs are normalized through `normalizePaymentProof` (`@napi-rs/canvas`), saved in private `payment-proofs/` storage, and streamed only to the owning borrower or authorized personnel with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.
6. **Data Privacy (RA 10173):** Receipts and audit rows store only masked mobile numbers (`0917 ••• 6315`), never raw PINs or unmasked borrower phone numbers in logs.

---

## How It Will Work

### Flow 1 — Borrower: Mock Pay in GCash → Generate & Download Receipt → Send to Admin

```text
[Student/Faculty clicks "Pay with GCash" on Printing / Fines / Service Charges]
          │
          ▼
[Step 1–3: Mock GCash Checkout on /payments/gcash?kind=<Kind>&targetId=<Id>]
  • Step 1: Enter 11-digit mobile number (09XXXXXXXXX; normalizes +63 / 63)
  • Step 2: Enter 4-digit mock PIN (masked input + eye toggle; never stored)
  • Step 3: Confirm bill title, exact server amount (₱0.00 fee), masked mobile
          │
          ▼
[POST /api/v1/user/payments/gcash-mock-pay]
  1. Verify active Student/Faculty account, bill ownership, GCash & Mock mode enabled
  2. Validate 11-digit mobile + 4-digit mock PIN in memory (discard PIN immediately)
  3. Lock target bill (FOR UPDATE); check no Pending submission already exists
  4. Generate unique 13-digit numeric GCash Ref. No. (900XXXXXXXXXX)
  5. Render Mock GCash Receipt PNG via @napi-rs/canvas ("MOCK GCASH — PRACTICE ONLY",
     Receiver: STI College Ormoc Library, Amount, 13-digit Ref. No., Masked Sender,
     Bill description, Asia/Manila timestamp) → normalize & save in private payment-proofs/
  6. Save mock_gcash_checkouts row (direction='BorrowerPayment', status='ReceiptGenerated')
          │
          ▼
[Step 4: Generated GCash Receipt Screen (on /payments/gcash or /payments/result?mockCheckout=<id>)]
  • Displays the generated Mock GCash Receipt PNG preview + Ref. No.
  • Button 1 (Secondary): "Download GCash receipt (PNG)"
      → GET /api/v1/user/payments/mock-gcash/:checkoutId/receipt-image?download=1
  • Button 2 (Primary):   "Send receipt to Admin"
      → POST /api/v1/user/payments/mock-gcash/:checkoutId/send-to-admin
          │
          ▼
[POST /api/v1/user/payments/mock-gcash/:checkoutId/send-to-admin]
  1. Verify borrower owns mock_gcash_checkouts row & status='ReceiptGenerated'
  2. Attach the already-stored Mock GCash Receipt PNG + 13-digit Ref. No. into
     gcash_payment_submissions (review_status='Pending') + gcash_payment_events ('Submitted')
  3. Update mock_gcash_checkouts.status = 'SentToAdmin', gcash_submission_id = <id>
  4. Notify Staff (Printing) / Librarian (all bills) in-app
  5. Redirect borrower to /payments/result?submission=<id> ("Sent to library staff for verification")
          │
          ▼
[Admin/Staff Verification in AdminPaymentsPage (already built!)]
  • Sees Pending submission with the Mock GCash Receipt PNG + 13-digit Ref. No.
  • Clicks "Verify & issue receipt" (with "Send proof receipt to user" checked by default)
  • Marks bill Paid, issues official PDF receipt, updates Clearance / Printing Queue,
    and sends proof receipt back to the borrower!
```

*(Note: If the Librarian turns on optional **Instant Auto-Verify** in Payments settings, Step 4 can settle immediately on mock pay and still let the borrower download both the Mock GCash Receipt PNG and the Official Library PDF Receipt.)*

---

### Flow 2 — Librarian (Admin): Mock Pay Printing Refund in GCash → Generate Receipt → Send to User

```text
[Librarian opens Admin Printing Queue → Refunds tab → clicks "Complete refund" on an Approved GCash refund]
          │
          ▼
[CompletePrintRefundDialog — "Mock GCash Pay" tab (alongside existing "Manual Ref + Upload" tab)]
  • Displays recipient borrower name, recipient GCash mobile (09XX XXX XXXX), exact refund amount (₱XX.XX)
  • Librarian enters:
      - Library mock GCash mobile number (09XXXXXXXXX, prefilled from Library GCash settings if set)
      - 4-digit mock PIN (validated in memory, never stored/logged)
      - Optional completion note
      - Checked by default: "Send GCash refund receipt to user" (In-App + optional School Email)
  • Clicks "Pay refund ₱XX.XX with Mock GCash & send receipt"
          │
          ▼
[POST /api/v1/admin/printing/refunds/:refundId/mock-gcash-complete]
  1. Require library.manage (Librarian only; Staff = 403) + CSRF + 10/min rate limit + UUID requestKey
  2. Validate mock mobile + 4-digit PIN in memory (discard PIN immediately)
  3. Lock print_payment_refunds row (FOR UPDATE); verify status='Approved' & method='GCash'
  4. Generate unique 13-digit mock GCash Ref. No. (900XXXXXXXXXX)
  5. Render Mock GCash Refund Receipt PNG via @napi-rs/canvas ("MOCK GCASH REFUND — PRACTICE ONLY",
     Sender: STI College Ormoc Library, Recipient: Borrower Name + Masked Mobile, Amount,
     13-digit Ref. No., Refund #, Asia/Manila timestamp) → normalize & save in private payment-proofs/
  6. Mark print_payment_refunds Completed (gcash_refund_reference, proof_storage_key, completed_by, completed_at),
     cancel linked print request, append print_payment_refund_events ('Completed'), deduct net printing revenue
  7. Record mock_gcash_checkouts row (direction='AdminRefund', status='Settled', print_refund_id)
  8. If sendReceiptToUser is true (default), call receiptDeliveryService.sendReceipt() for
     receiptKind='PrintingRefund', attaching the generated Mock GCash Refund Receipt PNG
     + official Refund PDF → delivered in-app (and via school email if requested)
          │
          ▼
[Post-Completion Confirmation for Both Sides]
  • Librarian sees confirmation with "Download GCash refund receipt (PNG)" + "Download refund record (PDF)"
  • Borrower receives in-app notification ("Printing refund completed — receipt sent") and sees on
    /student/printing: green "Refund completed" card with "View / Download GCash refund receipt (PNG)"
    and "Download refund record (PDF)"!
```

---

### Schema Plan — Migration `094_mock_gcash_checkout_mode.sql` (Additive, `public` Schema Only)

Migration `094` preserves all prior migrations (`001`–`093`) untouched:

```sql
-- 094_mock_gcash_checkout_mode.sql
-- Additive migration for two-way Mock GCash checkout (borrower payments + librarian refunds)
-- and generated mock GCash receipt PNG tracking.

ALTER TABLE gcash_payment_settings
  ADD COLUMN IF NOT EXISTS checkout_mode TEXT NOT NULL DEFAULT 'Both'
    CHECK (checkout_mode IN ('MockWallet', 'ManualReceipt', 'Both')),
  ADD COLUMN IF NOT EXISTS mock_auto_verify BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS mock_accept_any_credentials BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE print_payment_receipts DROP CONSTRAINT IF EXISTS print_payment_source;
ALTER TABLE print_payment_receipts
  ADD CONSTRAINT print_payment_source CHECK (
    (confirmation_source = 'Legacy' AND online_payment_attempt_id IS NULL)
    OR (confirmation_source = 'Staff' AND online_payment_attempt_id IS NULL
        AND payment_method IN ('Cash', 'GCash') AND transaction_fee_centavos = 0)
    OR (confirmation_source = 'MockGCash' AND online_payment_attempt_id IS NULL
        AND payment_method = 'GCash' AND transaction_fee_centavos = 0)
    OR (confirmation_source = 'Xendit' AND online_payment_attempt_id IS NOT NULL
        AND payment_method = 'Online')
  );

ALTER TABLE fine_payment_receipts DROP CONSTRAINT IF EXISTS fine_payment_source;
ALTER TABLE fine_payment_receipts
  ADD CONSTRAINT fine_payment_source CHECK (
    (confirmation_source = 'Legacy' AND online_payment_attempt_id IS NULL)
    OR (confirmation_source = 'Staff' AND online_payment_attempt_id IS NULL
        AND payment_method IN ('Cash', 'GCash') AND transaction_fee_centavos = 0)
    OR (confirmation_source = 'MockGCash' AND online_payment_attempt_id IS NULL
        AND payment_method = 'GCash' AND transaction_fee_centavos = 0)
    OR (confirmation_source = 'Xendit' AND online_payment_attempt_id IS NOT NULL
        AND payment_method = 'Online')
  );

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

ALTER TABLE mock_gcash_checkouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mock_gcash_checkouts FROM PUBLIC, anon, authenticated;
```

---

### Backend Modules & API Endpoints (`apps/api`)

1. **Create `apps/api/src/modules/payments/mock-gcash-receipt.image.ts` (+ `.test.ts`):**
   - Generates a clean, high-resolution (`720×1120`) PNG receipt via `@napi-rs/canvas` for both:
     - **Borrower Payment Receipt:** GCash-style blue header with clear **`MOCK GCASH RECEIPT — PRACTICE ONLY`** pill, green check badge, amount (`PHP XX.XX`), Receiver (`STI College Ormoc Library`), Masked Sender (`09XX ••• XXXX`), Bill description, formatted 13-digit `Ref. No.`, and `Asia/Manila` timestamp.
     - **Admin Refund Receipt:** Clear **`MOCK GCASH REFUND — PRACTICE ONLY`** pill, amount returned (`PHP XX.XX`), Sender (`STI College Ormoc Library`), Recipient Borrower Name + Masked Mobile, Refund Number (`RF-YYYYMMDD-XXXXXX`), formatted 13-digit `Ref. No.`, and `Asia/Manila` timestamp.
   - Output is passed through `normalizePaymentProof()` so every generated image obeys the same 3 MB / PNG / SHA-256 pipeline as user uploads.
2. **Create `apps/api/src/modules/payments/mock-gcash.service.ts` (+ `.pg.test.ts`):**
   - `borrowerMockPay(actor, body)`: validates mobile + 4-digit mock PIN in memory, generates unique 13-digit ref, renders & stores Mock GCash Receipt PNG, inserts `mock_gcash_checkouts` (`ReceiptGenerated` — or auto-submits / auto-settles depending on settings). Returns `{ checkoutId, gcashReference, amountPhp, senderMaskedMobile, status, receiptImageUrl, receiptDownloadUrl, submissionId? }`.
   - `borrowerSendReceiptToAdmin(actor, checkoutId)`: verifies ownership + `status === 'ReceiptGenerated'`, reads the stored receipt image metadata, creates the `gcash_payment_submissions` (`Pending`) row + `gcash_payment_events` (`Submitted`) + staff notifications atomically, updates `mock_gcash_checkouts.status = 'SentToAdmin'`. (Idempotent if already sent — returns existing `submissionId`.)
   - `readReceiptImage(actor, checkoutId)`: streams the private PNG to the owning borrower or authorized Librarian/Staff (`Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`).
   - `librarianMockPayRefund(actor, refundId, body)`: `library.manage` only; validates mobile + 4-digit mock PIN in memory; locks `Approved` GCash refund (`FOR UPDATE`); generates unique 13-digit ref + Mock GCash Refund Receipt PNG; completes the refund (`printingRefundsService` transaction); records `mock_gcash_checkouts` (`AdminRefund`); optionally calls `receiptDeliveryService.sendReceipt()` (`PrintingRefund`) to send the generated GCash refund receipt + refund PDF straight to the borrower!
3. **Update `apps/api/src/modules/payments/payments.routes.ts` & `apps/api/src/modules/printing/printing.routes.ts` (+ route tests):**
   - `GET /api/v1/user/payments/gcash-options` — adds `checkoutMode`, `mockAutoVerify`, `mockAcceptAnyCredentials`, `mockDemoAccounts` (when preset mode), plus any un-sent `pendingMockCheckout` for that bill so a page refresh doesn't lose a generated receipt!
   - `POST /api/v1/user/payments/mock-gcash/pay` (`Student`/`Faculty`, CSRF, `10/min` rate limit).
   - `POST /api/v1/user/payments/mock-gcash/:checkoutId/send-to-admin` (`Student`/`Faculty`, CSRF, `10/min` rate limit).
   - `GET /api/v1/user/payments/mock-gcash/:checkoutId/receipt-image` (`Student`/`Faculty`, supports `?download=1`).
   - `POST /api/v1/admin/printing/refunds/:refundId/mock-gcash-complete` (`library.manage`, CSRF, `10/min` rate limit).
   - `GET /api/v1/admin/printing/refunds/:refundId/proof-image?download=1` (extend existing proof-image route to support `?download=1` `Content-Disposition: attachment` for both borrower and Librarian!).

---

### Frontend Screens (`apps/web`, `sti-vaadin-design-system` + `sti-ux-qa-critic`)

1. **Create `apps/web/src/features/payments/MockGcashCheckoutCard.tsx` (+ `.test.tsx`):**
   - 4-stage Vaadin Lumo + STI `#0b5ea2` card (dark & light mode native):
     - **Step 1 — Mobile number:** `09XXXXXXXXX` input (+63 normalization, live `0 / 11` digit count, inline validation, optional quick-fill test chip if preset mode).
     - **Step 2 — 4-digit mock PIN:** numeric masked input + show/hide toggle + *"Mock PIN only — never enter your real GCash MPIN"* notice.
     - **Step 3 — Confirm payment:** bill summary, exact server amount, `₱0.00` fee, masked mobile, primary CTA **`Pay ₱XX.XX with Mock GCash`**.
     - **Step 4 — Generated GCash Receipt:** renders the server-generated **Mock GCash Receipt PNG** inline with:
       - **`Download GCash receipt (PNG)`** (downloads the image file).
       - **`Send receipt to Admin`** (primary button — submits the generated receipt + 13-digit Ref. No. directly to the Admin/Staff verification queue and navigates to `/payments/result?submission=...`).
2. **Update `apps/web/src/features/payments/GcashPaymentPage.tsx` (+ `.test.tsx`):**
   - Supports `checkoutMode`:
     - `'MockWallet'` → shows `<MockGcashCheckoutCard />`.
     - `'ManualReceipt'` → shows the existing manual QR + 13-digit Ref. No. + screenshot upload form.
     - `'Both'` → shows a clean 2-tab toggle (**Mock GCash (Number + PIN)** | **Upload GCash Receipt**).
   - Restores an unsent `pendingMockCheckout` automatically if the borrower refreshes before clicking **Send receipt to Admin**.
3. **Update `apps/web/src/features/printing/CompletePrintRefundDialog.tsx` (+ `.test.tsx`):**
   - For GCash refunds, adds a clean 2-mode toggle inside the dialog:
     - **Mock GCash Pay (Number + PIN)** (default when mock mode enabled): shows recipient borrower GCash name/mobile + exact refund amount, Library mock mobile number input (`09XXXXXXXXX`), 4-digit mock PIN input (never stored), optional note, checked-by-default **"Send GCash refund receipt to user"** (+ optional school email toggle), and primary CTA **`Pay refund ₱XX.XX with Mock GCash & send receipt`**.
     - After completion, shows a crisp success state inside the dialog (or parent banner) with **`Download GCash refund receipt (PNG)`** and **`Download refund record (PDF)`** before closing!
     - **Manual Ref + Screenshot** tab preserves the existing manual 13-digit ref + image upload workflow.
4. **Update `apps/web/src/features/printing/StudentPrintingPage.tsx`:**
   - Inside the borrower's **`View GCash refund proof`** modal, add a **`Download GCash receipt (PNG)`** button alongside **Close** so borrowers can also save the refund GCash receipt PNG sent by the Librarian!
5. **Update `apps/web/src/features/payments/GcashAvailabilitySetup.tsx`:**
   - Librarian controls for **GCash checkout mode** (`Mock GCash + Manual Upload`, `Mock GCash only`, `Manual Upload only`), **Mock credentials** (`Any 09XXXXXXXXX + 4-digit PIN` vs `Preset test accounts`), and **Borrower receipt flow** (`Send to Admin for verification` vs `Auto-verify instantly`).

---

## Phased Implementation Plan (TDD)

### Phase 1 — Migration `094`, Receipt PNG Generator & Backend Services (`feat/mock-gcash-number-pin-checkout`)
1. Write `database/supabase/094_mock_gcash_checkout_mode.sql` + PGlite migration test (`mock-gcash.migration.pg.test.ts`).
2. Build `mock-gcash-receipt.image.ts` + unit test (`mock-gcash-receipt.image.test.ts`) verifying valid PNG output for both Borrower Payment and Admin Refund receipts.
3. Update `gcash-availability.ts` for the 3 new Librarian settings.
4. Build `mock-gcash.service.ts` + PGlite tests (`mock-gcash.service.pg.test.ts`) covering borrower mock pay → receipt PNG generation → send-to-admin → staff verify, idempotent retries, librarian mock GCash refund payout → receipt PNG generation → borrower proof delivery, RBAC (`Staff` 403 on refunds), and zero PIN persistence.
5. Mount borrower & admin routes in `payments.routes.ts` and `printing.routes.ts` + supertest route tests (`mock-gcash.routes.test.ts`).

### Phase 2 — Borrower & Librarian Mock GCash UI
1. Extend `payments-api.ts` and `printing-api.ts` with mock pay, send-to-admin, download PNG, and admin mock refund completion methods.
2. Build `MockGcashCheckoutCard.tsx` (+ `.test.tsx`) and wire into `GcashPaymentPage.tsx` (+ `.test.tsx`).
3. Add **Mock GCash Pay (Number + PIN)** mode + post-payout receipt download into `CompletePrintRefundDialog.tsx` (+ `.test.tsx`) and add PNG download to borrower refund proof modal on `StudentPrintingPage.tsx`.
4. Add Librarian settings toggles to `GcashAvailabilitySetup.tsx`.
5. Run API & Web tests, `npm run typecheck`, `npm run build`, combined security/DB/React review, and live desktop + mobile browser QA on `http://localhost:5173`.

---

## Implementation Tracking

- [x] Ethan approves this updated two-way plan and confirms the open questions below.
- [x] Phase 1: Write `094_mock_gcash_checkout_mode.sql`, `mock-gcash-receipt.image.ts`, `mock-gcash.service.ts`, route wiring, and PGlite/supertest tests.
- [x] Phase 2: Build `MockGcashCheckoutCard.tsx`, update `GcashPaymentPage.tsx`, `CompletePrintRefundDialog.tsx`, `StudentPrintingPage.tsx`, and `GcashAvailabilitySetup.tsx` with Vitest tests.
- [ ] Apply `094_mock_gcash_checkout_mode.sql` to live Supabase only after Ethan's explicit go-ahead.
- [ ] Run `npm test`, `npm run typecheck`, `npm run build`, security/DB/React review, and live desktop + mobile browser QA.

---

## Open Questions for Ethan (Confirm Before Building)

1. **Mock mobile & PIN rule:** Should both borrower mock pay and admin mock refund accept **any valid 11-digit `09XXXXXXXXX` + any 4-digit PIN** (recommended — fastest for demos), or only the **10 preset test numbers + matching PINs**?
2. **Borrower "Send receipt to Admin" step:** After mock paying and seeing the generated GCash receipt PNG, do you prefer the **explicit 2-button screen** (`Download GCash receipt (PNG)` + `Send receipt to Admin`, recommended so you can demo downloading and sending to Admin), or **auto-sending to Admin immediately** while still showing `Download GCash receipt (PNG)`?

---

## Change Log

| Date | Change |
| --- | --- |
| 2026-12-08 | Drafted initial implementation plan (`Status: planned`, no code changes) for Mock GCash checkout using mobile number + 4-digit PIN backed directly by Supabase Postgres (`094_mock_gcash_checkout_mode.sql`). |
| 2026-12-08 | Expanded plan per Ethan's direction (`Status: planned`, still no code changes) into a complete two-way Mock GCash flow: (1) borrower mock pay generates a server-rendered **Mock GCash Receipt PNG** that the borrower can **download** and **send to Admin/Staff** into the existing verification queue, and (2) Librarian can **mock pay GCash printing refunds** (number + 4-digit PIN) inside `CompletePrintRefundDialog`, generating a **Mock GCash Refund Receipt PNG**, completing the refund, and automatically **sending the receipt to the borrower** (with PNG + PDF download on both sides). |
| 2026-12-09 | Implemented Phase 1 and Phase 2 locally on branch `feat/mock-gcash-number-pin-checkout` (`Status: inprogress` until `094_mock_gcash_checkout_mode.sql` is applied to live Supabase and live browser QA is run). Existing system features, manual GCash upload, and manual refund completion were preserved untouched. |
