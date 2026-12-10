# One-Cycle End-to-End Project Flow Stabilization & Polish Plan

- **Date created:** 2026-11-28
- **Date last updated:** 2026-11-28
- **Status:** `planned`
- **Target branch:** `feat/one-cycle-end-to-end-polish` (branched from current `feat/sir-gerzon-revisions-phase-3`)
- **Migrations tracker (from `.cursor/agent-protocol.md`):** Latest applied migration is **`091_student_promotion_rules.sql`** (2026-11-28); next available migration number is **`092`**. No new database schema migration is required for Stages 1–4 unless an optional defense seed table is requested.

---

## Why

The owner wants to run one complete, unbroken operational cycle ("1 cycle") across the entire STI College Ormoc Integrated Library Management System without hitting blocking errors, hidden prerequisites, or dead ends:

1. **Add a book & select/create a category** without errors.
2. **Bulk import Students and Faculty** for semester enrollment.
3. **Bulk import Books** into the catalog.
4. **Use Attendance In and Out** smoothly at the counter/scanner.
5. **Book / Reserve a book** (both available-copy counter handover and unavailable-copy waitlist reservation) and complete borrow & return.
6. **Send a Print / Photocopy request and pay Online OR Offline in cash at the counter.**
7. **Verify Clearance** (seeing blockers from unreturned books, fines, or lost books, settling them, or applying an authorized override to reach `Cleared`).

While all seven modules exist and compile cleanly (`npm run typecheck` passes), an end-to-end audit revealed specific runtime friction points, a `/api/health` schema-readiness column-name mismatch, missing template downloads, and UI gaps (such as hiding the "Pay cash at library / Pay online" selector on regular `Print` requests) that prevent a smooth single-cycle run.

---

## How — 4-Stage Implementation Approach

### Stage 1: Health Check & Pre-Flight Operational Readiness (No Schema Migration)

1. **Fix `/api/health` schema readiness false-negative (`503 DATABASE_MIGRATION_REQUIRED`):**
   - In [schema-readiness.ts](../apps/api/src/core/schema-readiness.ts), update the expected column names in `REQUIRED_COLUMNS` to match the live applied Supabase schema:
     - `auth_sessions`: replace legacy `'expires'` with `'expires_at'`.
     - `attendance_confirmation_requests`: replace legacy `'request_id'` and `'log_id'` with `'confirmation_id'`, `'request_key'`, and `'expected_log_id'`.
   - Update unit tests in `schema-readiness.test.ts` so `/api/health` returns `200 OK` (`ready: true`).
2. **Pre-flight setup & time-window readiness check:**
   - Ensure clear, actionable guidance when library operating hours, borrowing/returning time windows, managed shelves, or print paper stock pricing rules are not yet configured, so tests run at any hour of the day do not fail with cryptic errors.

---

### Stage 2: Catalog & Bulk Import Smoothness (Steps 1, 2 & 3)

1. **Step 1 — Add a Book & Inline Category Selection ([AddMultipleCopiesModal.tsx](../apps/web/src/features/catalog/AddMultipleCopiesModal.tsx)):**
   - When creating a new category via the inline **"+ Add category"** modal inside Add Book, pre-select the first available Managed Shelf by default so non-technical users don't get blocked by an empty shelf dropdown.
   - Add a quick **"Try sample ISBN"** or clear format hint under the optional ISBN field so testers know they can either leave ISBN blank, type a Title to auto-fill via API, or enter a real 10/13-digit ISBN.
   - Make the "Review before saving" transition scroll smoothly and highlight the final **"Confirm & Save Book"** button so the two-step confirmation never feels stuck.
2. **Step 2 — Bulk Import for Students & Faculty ([EnrollmentPage.tsx](../apps/web/src/features/users/EnrollmentPage.tsx)):**
   - Add a **"Download sample Student roster (.csv)"** and **"Download sample Faculty roster (.csv)"** button directly inside the `Upload roster` card on `EnrollmentPage.tsx` with the exact required headers (`Student ID`, `First Name`, `Last Name`, `Program`, `Year Level`, `School Email` for Students; `Faculty ID`, `First Name`, `Last Name`, `Department`, `School Email` for Faculty).
   - Surface clear step-by-step guidance on the Enrollment card (`1. Create/Select Draft Semester → 2. Upload Complete Roster → 3. Start Semester → 4. Register or Send Activation Emails`).
3. **Step 3 — Bulk Import for Books ([HoldingsImportPage.tsx](../apps/web/src/features/catalog/HoldingsImportPage.tsx) & [import-automation.service.ts](../apps/api/src/modules/catalog/import-automation.service.ts)):**
   - Add a **"Create missing categories from file & approve ready rows"** one-click action when imported rows reference category names that do not yet exist in `categories`, assigning them to the default managed shelf so bulk book imports don't stall on `Missing Category`.
   - Keep specific row/column validation summary badges visible at the top of the review table with one-click filter toggles.

---

### Stage 3: Operations Flow — Attendance In/Out, Borrow/Reserve & Print Online/Counter Payment (Steps 4, 5 & 6)

1. **Step 4 — Attendance In and Out ([AttendanceScannerModal.tsx](../apps/web/src/features/attendance/AttendanceScannerModal.tsx) & Admin Attendance Table):**
   - If a visitor is scanned for **Time Out** within the 30-second anti-double-scan cooldown window after checking in, show a clear, human-friendly notice explaining the remaining seconds **and** allow staff at the desk to click **"Confirm Time Out Now"** (bypassing the accidental-double-scan guard when a staff member explicitly confirms checkout at the desk).
   - Keep the **"User has no mobile device — Select purpose at desk"** inline confirmation flow prominent for both QR scans and typed School IDs.
2. **Step 5 — Book / Reserve a Book & Counter Circulation ([BookCatalog.tsx](../apps/web/src/features/catalog/BookCatalog.tsx), [BookCartDrawer.tsx](../apps/web/src/features/catalog/BookCartDrawer.tsx), [CirculationDesk.tsx](../apps/web/src/features/circulation/CirculationDesk.tsx)):**
   - Clearly label the two circulation paths in the Student/Faculty catalog and slide-over Cart drawer:
     - **Available copies (`> 0 available`):** *"Request for Counter Handover"* → appears immediately in **Borrow & Return Desk → Ready for Counter Handover**.
     - **Unavailable titles (`0 available`):** *"Join Waitlist Reservation"* → appears in **Book Queue / Reservations**.
   - Ensure the inline **"Check in here"** attendance button on `CirculationDesk.tsx` checks the borrower into attendance in one click if they forgot to scan into the library before approaching the counter.
3. **Step 6 — Print Request with Online OR Counter Cash Payment ([PrintRequestForm.tsx](../apps/web/src/features/printing/PrintRequestForm.tsx) & [StudentPrintingPage.tsx](../apps/web/src/features/printing/StudentPrintingPage.tsx)):**
   - **Enable Payment Method choice on `Print` requests (not just `Photocopy`):** In `PrintRequestForm.tsx`, render the **"How will you pay? (`Pay cash at library` / `Pay online`)"** selector for **both** `Print` and `Photocopy` requests, and pass the selected `payment_method` (`'Cash'` or `'Online'`) on submission.
   - **Allow switching between Counter Cash and Online Payment on unpaid requests:** In `StudentPrintingPage.tsx`, when an unpaid request is ready for payment, let the user either click **"Pay online"** (`PaymentAction`) or view/select **"Pay cash at library counter"** (while staff can always collect cash from `AdminPrintingPage` via `PrintCounterPaymentDialog` regardless of the initial preference).

---

### Stage 4: Clearance Resolution Shortcuts & 1-Cycle Demo Kit (Step 7)

1. **Step 7 — Actionable Clearance Resolution ([AdminClearancePage.tsx](../apps/web/src/features/clearance/AdminClearancePage.tsx) & Student Clearance):**
   - Inside the Student Clearance Detail modal in `AdminClearancePage.tsx`, add direct next-step action links alongside each active blocker so staff never hit a dead end:
     - Unreturned / Overdue loan → **"Go to Borrow & Return Desk"** (pre-filled with the borrower's School ID / barcode).
     - Unpaid fine → **"Go to Fines & Payments"** (pre-filtered to the student's School ID to collect full cash payment).
     - Lost book report → **"Confirm / Settle Lost Book"** inline action.
2. **1-Cycle Demo & Defense Kit (`docs/runbooks/one-cycle-demo-guide.md`):**
   - Document the exact 7-step click-by-click 1-cycle script and provide ready-to-use sample CSV data snippets for Student Roster, Faculty Roster, and Book Bulk Import so the entire lifecycle can be demonstrated in one sitting.

---

## Implementation Tracking

- [ ] **Stage 1:** Fix `/api/health` schema-readiness column names (`auth_sessions.expires_at`, `attendance_confirmation_requests.*`) + unit tests.
- [ ] **Stage 2:** Smooth Add Book + Category default shelf, add Student/Faculty roster CSV template downloads on `EnrollmentPage.tsx`, and add missing-category auto-create helper on `HoldingsImportPage.tsx`.
- [ ] **Stage 3:** Add desk override for 30s Attendance In→Out cooldown, clarify Cart Handover vs. Waitlist Reservation labels, and enable **Pay cash at library / Pay online** for both `Print` and `Photocopy` requests.
- [ ] **Stage 4:** Add direct blocker resolution links in `AdminClearancePage.tsx` and write the `docs/runbooks/one-cycle-demo-guide.md` walkthrough.
- [ ] **Verification:** Run `npm test`, `npm run typecheck`, and `npm run build`.

---

## Change Log

| Date | Change |
| --- | --- |
| 2026-11-28 | Created 4-stage plan in `docs/plans/2026-11-28-one-cycle-end-to-end-flow-plan.md` covering all 7 steps of the owner's 1-cycle project flow. Status set to `planned` awaiting owner go-ahead. |
