# Sir Gerson MS Teams Revisions — Phased Plan

- **Date created:** 2026-12-10
- **Date last updated:** 2026-12-10
- **Status:** `built` (Phases 1–7 implemented in working tree on `feat/mock-gcash-number-pin-checkout`; Phase 6 demo seeder written, waiting on Ethan's go-ahead to run `--apply` on live Supabase; no new schema migrations required)
- **Source:** `sir-gerson-revisions-ms-teams.pdf` (2 pages) plus Ethan's revision list of 2026-12-10
- **Migration tracker:** latest applied `095_lost_book_custom_settlement_options.sql`; next available **`096`**. This plan expects **no new migration**, unless Phase 0 finds that the "Record fine" error comes from a missing table or column. Whenever any phase needs an unapplied or new migration (`096+`) for the feature to work, applying that migration (with Ethan's go-ahead) is a required step before closing the phase.

---

## Why

Sir Gerson's review asks for wording fixes (Student ID / Employee ID), stricter but fairer validation, a simpler Record violation form, fewer payment screens (no service charges, no GCash setup, no "send receipt"), a cash option for printing, better roster tools, and sample records for the demo. One item is a real defect: recording a violation that reaches the fine step fails with *"This module is unavailable until the required database migrations are applied."*

## Phase overview

| Phase | Theme | Branch | Schema change | Risk |
| --- | --- | --- | --- | --- |
| 0 | Get ready and find the cause of the fine error | none (checks only) | none | Low |
| 1 | Quick removals and wording fixes | `fix/teams-labels-and-removals` | none | Low |
| 2 | Shared validation: school email and Student ID | `fix/teams-email-and-id-validation` | none | Medium |
| 3 | Record violation redesign and fine error fix | `feat/teams-record-violation` | maybe (Phase 0 decides) | Medium |
| 4 | Enrollment and user roster tools | `feat/teams-enrollment-roster` | none | Medium |
| 5 | Printing: pay at the counter | `feat/teams-print-pay-at-counter` | none | Low |
| 6 | Sample (demo) data | `chore/teams-demo-seed` | none (data only) | High (writes data) |
| 7 | Recommended: other PDF items not in Ethan's list | `fix/teams-pdf-leftovers` | none | Low |

The phases go in this order because each one gets the shared pieces ready for the next. Phase 2's validation rules are reused in Phases 3 and 4. Phase 6 goes last so the sample data matches the finished screens.

---

## Phase 0 — Get ready (no code changes)

1. **Finish the current branch first.** `feat/mock-gcash-number-pin-checkout` has 58 changed files (+4,639 / −936) that are not committed. Commit or park them before branching so the revision changes do not mix with the GCash work. New branches start from `main`.
2. **Find the cause of the "Record fine" error (read-only).** The message comes from the catch-all handler in [app.js](apps/api/src/app.js#L259-L265). That handler runs whenever Postgres reports a missing table (`42P01`) or a missing column (`42703`). The fine step in `conduct.service.ts` writes to `fines`, `fine_infractions`, `conduct_incidents` (column `source`), `conduct_events` and `notifications` (`action_path`, `priority`, `dedupe_key`, `scheduled_for`, `delivered_at`).
   - Run a `BEGIN READ ONLY` check against `information_schema.columns` for those tables. It returns column names only and no personal data.
   - Read the API log line for the failing request to get the exact table or column.
   - Result: either (a) a written but unapplied migration, which must be queued and applied (with Ethan's go-ahead) before closing Phase 3 so the feature works live, or (b) a code query that names a column that does not exist, which becomes a code fix in Phase 3.
3. **Read-only counts, run before Phase 1 and Phase 2 start (they return counts, never names):**
   - Unpaid or open service charges. If there are any, decide how to close them before removing the screen.
   - Student `school_id` values that are not all digits. If there are any, decide on a cleanup before making the rule numbers-only.
   - Current GCash configuration values (enabled, checkout mode). These values stay fixed once the setup screen is removed.
4. **Confirm the open decisions** at the end of this document.

---

## Phase 1 — Quick removals and wording fixes

**Goal:** Remove screens Sir Gerson rejected and fix wording. No database change.

### 1a. Remove service charges
- Remove the **Service charges** tab from Fines management ([AdminFinesPage.tsx](apps/web/src/features/fines/AdminFinesPage.tsx#L36-L43)) and delete the `ServiceChargesPanel` usage.
- Remove "Service charges" from the GCash payments type filter ([AdminPaymentsPage.tsx](apps/web/src/features/payments/AdminPaymentsPage.tsx#L329)) and from page captions (`AdminPaymentsPage`, `LibraryFundsSummary`, `GcashPaymentPage`).
- API: block new service charges with a clear message (`SERVICE_CHARGES_RETIRED`). Old rows and receipts stay **readable** so library-funds totals and receipt history still add up. Keep the tables (backward-safe).
- **Recommendation:** keep the `'Other'` payment kind in receipt and report code so older receipts still show a label.

### 1b. Remove GCash setup
- Remove the **GCash setup** tab and the `GcashAvailabilitySetup` component from [AdminPaymentsPage.tsx](apps/web/src/features/payments/AdminPaymentsPage.tsx#L249-L268).
- The saved configuration stays as it is in the database (checked in Phase 0). The API config routes stay but are no longer linked anywhere.

### 1c. GCash payments search box
- Change the placeholder from "Search ref #, name, or school ID" to **"Search ref #, name, or Student ID"** ([AdminPaymentsPage.tsx](apps/web/src/features/payments/AdminPaymentsPage.tsx#L336-L339)), including the screen-reader label.

### 1d. Remove "Send receipt to Library Staff"
- In [MockGcashCheckoutCard.tsx](apps/web/src/features/payments/MockGcashCheckoutCard.tsx#L416-L432), keep only **Download receipt**.
- This is safe: `borrowerMockPay` already marks the payment as verified when the user pays, so the send step only sent a copy and did not record anything.

### 1e. "School ID" → "Student ID" / "Employee ID" (wording only)
- Students see **Student ID**. Faculty see **Employee ID**. Mixed screens say **Student or Employee ID**, for example password recovery, circulation desk, the users table header, the operational reports column, and the circulation monitor search.
- The database column `school_id` keeps its name. Only the visible text changes.
- **Recommendation:** add one small helper `idLabel(role)` so every screen uses the same words.

**Done when:** all four removals are gone from the screens, no "School ID" text is left in the web app (checked with a search), and tests, typecheck and build pass.

---

## Phase 2 — Shared validation rules

**Goal:** One rule per field, the same in the browser and the API.

### 2a. School email: accept `@ormoc.sti.edu.ph` and `@ormoc.sti.edu`
Today five different checks exist and all of them reject `@ormoc.sti.edu`:

| File | Current rule |
| --- | --- |
| [account-auth.validation.ts](apps/api/src/modules/auth/account-auth.validation.ts#L8) | `@ormoc.sti.edu.ph` only |
| [enrollment-parser.ts](apps/api/src/modules/enrollment/enrollment-parser.ts#L12-L13) | `@ormoc.sti.edu.ph` only (plus a warning for other `sti.edu.ph`) |
| [auth.validation.js](apps/api/src/modules/auth/auth.validation.js#L1) | `@ormoc.sti.edu.ph` or `@sti.edu` |
| [overdue-email.worker.ts](apps/api/src/modules/notifications/overdue-email.worker.ts#L6) | `@ormoc.sti.edu.ph` or `@sti.edu` |
| [ownership-transfer.policy.ts](apps/api/src/modules/users/ownership-transfer.policy.ts#L8) | ends with `@ormoc.sti.edu.ph` |
| [AdminLoginPage.tsx](apps/web/src/features/auth/AdminLoginPage.tsx#L11) | `@ormoc.sti.edu.ph` only |

- Make one shared rule, `isOrmocSchoolEmail`: the part after `@` must be exactly `ormoc.sti.edu.ph` or `ormoc.sti.edu` (any letter case, spaces trimmed). Use it in all six places and in the late-enrollment and faculty roster email fields.
- The rule rejects look-alike domains (`ormoc.sti.edu.ph.evil.com`, `xormoc.sti.edu`). Cover this with fast-check property tests.
- New message: *"Use your Ormoc school email (ending in @ormoc.sti.edu.ph or @ormoc.sti.edu)."*
- This also covers the PDF item "faculty Outlook email must have @ormoc.sti".

### 2b. Student ID: numbers only
- Student ID inputs use `inputMode="numeric"`, keep only digits as the user types, and show *"Student ID uses numbers only."*
- API: Student IDs must match digits only. They are kept as **text** so leading zeros stay (for example `02000123456`). The roster parser already warns when Excel turns an ID into a number.
- Scope: student roster import, late student entry, student registration, Record violation, circulation "Enter Student ID". **Employee IDs and staff IDs keep the current rule** because staff accounts can contain letters.
- **Decision needed:** the allowed length (recommended: 6–15 digits after checking real roster files).

**Done when:** shared helpers have unit and property tests, every listed screen uses them, and old valid emails (`@ormoc.sti.edu.ph`) still sign in.

---

## Phase 3 — Record violation redesign and fine error fix

**Goal:** Staff can find the person by name or Student ID, pick or add a category, and record the fine without errors. All changes are in [ViolationRecordForm.tsx](apps/web/src/features/fines/ViolationRecordForm.tsx) plus a small API addition.

### 3a. Fix the "Record fine" error
- Apply the fix found in Phase 0: if it is a missing migration (an unapplied existing file or a new `096+` file), apply it via `npm run db:supabase -w @sti-library/api -- <file>.sql` after Ethan's go-ahead, update the migration tracker in `.cursor/agent-protocol.md`, and verify the fine flow live so the "required database migrations" error is gone; if it is a code query mismatch, fix the query.
- Add the missing table or column to `REQUIRED_COLUMNS` in `schema-readiness.ts` so startup reports it next time instead of the user finding it.
- Add a PGlite test (`conduct-test-db.ts`) that records a warning, then a fine, from start to end.

### 3b. Find the person by name or Student ID, then auto-fill
- Rename the label "School ID" to **Student ID** ([line 107](apps/web/src/features/fines/ViolationRecordForm.tsx#L107)).
- Add a **Student name** field next to it. Both fields search as the user types (wait 250 ms, at least 2 characters, at most 8 matches). Each match shows name, Student ID, program/strand and year level.
- Picking a match fills Student ID, name, role, program/strand and year level (read-only), then loads the warning steps as it does today.
- New API: `GET /api/v1/admin/fines/violations/people?q=` returns only those fields, staff only, with parameterized `ILIKE` search and a result limit.
- If the person is Faculty, the screen shows **Employee ID**. Faculty violations stay at a ₱0 fine, as today.

### 3c. Category dropdown
- No default: the first option is a disabled **"Select a category"** ([line 22](apps/web/src/features/fines/ViolationRecordForm.tsx#L22) currently picks the first category). Saving is blocked until a category is chosen, with a clear message.
- The list comes from Library maintenance → Violation rules, as today.
- Last option: **"+ Add a new category…"**. It opens an inline field for the category name and the fine amount. Warnings follow the shared warning rule. Saving calls the existing `POST /api/v1/admin/violation-categories`. The new category is selected at once and appears in maintenance.
- Duplicate names are already blocked by the database (`lower(name)` unique index). Show the message *"This category already exists."* and select the existing one.
- Only roles allowed to manage violation rules see the add option.

### 3d. Remove "From the paper log"
- Remove the checkbox ([lines 142–150](apps/web/src/features/fines/ViolationRecordForm.tsx#L142-L150)). New records always use `fromPaperLog: false`.
- Existing "Paper log" records keep their badge in history and in the drawer. Nothing is deleted.

**Done when:** a warning and a fine both save on a local run, the screen is checked at http://localhost:5173, and tests cover search, category placeholder, add category and save.

---

## Phase 4 — Enrollment and user roster tools

### 4a. Faculty enrollment labels
- [LateEnrollment.tsx](apps/web/src/features/users/LateEnrollment.tsx) always says "Add late students" and "Student ID". Give it a `role` prop:
  - Faculty: title **Add late faculty**, **Employee ID**, **Department** instead of "Program or strand", no year level, success text "faculty added".
  - Students: **Add late students**, **Student ID** (numbers only, from Phase 2).
- Check `RosterPreviewTable` and the roster headings for the same words.

### 4b. Remove single rows after importing a roster file
- In the roster preview, each row gets a **Remove** button with Undo. Removed rows are greyed out and left out of the counts.
- The API must accept the list of removed row numbers together with the review token and skip those rows on the server. Hiding them only in the browser would let removed rows save.
- **Decision needed:** whether "after importing" also means removing one person from an already saved semester roster. That would need a new endpoint with an audit log, and it would be blocked if the person already has an account with loans or fines.

### 4c. Roster filters and sorting
- **Enrollment → Student roster** (`RosterRecords` in [EnrollmentPage.tsx](apps/web/src/features/users/EnrollmentPage.tsx#L207-L242)): add filters for program/strand, year level and account status, plus sort by name, ID or year. Faculty roster: filter by department.
- **Users management** ([AdminUsersPage.tsx](apps/web/src/features/users/AdminUsersPage.tsx#L102-L112)): add a year level filter, a department filter for faculty, a program/strand dropdown (PDF), and sortable columns.
- API: add filter parameters with a fixed list of allowed sort values, built only with parameterized SQL.
- **Note:** students have a *program* but no stored *department*. Recommendation: filter students by program/strand and faculty by department. A department filter for students would need a program-to-department list (a later, separate change).

**Done when:** a faculty late entry shows only faculty words, removed preview rows are not saved (API test), and filters and sorting work on both pages.

---

## Phase 5 — Printing: pay at the counter

- In [PrintRequestForm.tsx](apps/web/src/features/printing/PrintRequestForm.tsx#L70), **Print** requests are always sent as `Online`. Only Photocopy offers Cash. Add a clear choice for both services: **Pay with GCash** or **Pay at the library counter**.
- The API already accepts `Cash` (`printing-phase-one.service.ts` stores `preferred_payment_method`), so this is mostly screen work plus tests.
- Counter choice: the request shows "Pay ₱X at the library counter" with no GCash steps. Staff collect with the existing **Receive cash / pay later** action in the printing queue.
- On payment screens, replace the small "or pay at counter" text in `PaymentAction` with a proper option.
- The send-receipt removal is already done in Phase 1d. Users can only download their receipt.

**Done when:** a Print request can be submitted as counter payment, staff can collect it, and the receipt downloads.

---

## Phase 6 — Sample (demo) data

**Goal:** Every records screen (fines, violations, payments, printing, loans, reservations, attendance, lost books) shows realistic data for the demo.

- Mock data in API source code is **not allowed** (`core/no-mock-data.test.ts`). Sample data will be a **separate seed script**: `apps/api/scripts/seed-demo-data.ts` with `--apply` and `--remove`.
- **Fake people only** (Data Privacy Act, RA 10173): a reserved Student ID range (for example `9990000001`+), clearly fake names, and `demo.` email addresses. No real student data.
- Every seeded row is tagged (for example notes `DEMO DATA`) so `--remove` deletes exactly those rows and nothing else.
- Records are made through the same service functions the app uses where possible, so totals, receipts and warning steps stay consistent.
- The script can run twice without making duplicates. It runs in one transaction.
- Running it touches the live database, so it is on the guard's ask list. **It runs only after Ethan approves that exact run.**

---

## Phase 7 — Recommended: other PDF items not in Ethan's list

These items are in Sir Gerson's PDF but not in the 2026-12-10 list. Recommendation: do them, since they are small and Sir Gerson will look for them.

- A lost-book report can be edited when it was a mistake. Reported lost books are archived. No **Return book** button after a book is reported lost.
- Borrowing policies: the opening and closing time pickers must allow **11:59**.
- One date format everywhere (**mm/dd/yy**, as written in the PDF).
- Rename **Book queue** → **Reservation queue** (navigation, dashboard, page title).
- Rename **Library setup** → **Library maintenance** (page title, links, help text such as "Library setup → Violation rules").
- Book fines and violation fines are shown separately on the fines page and the user's fines page.
- A **red asterisk** on every required field (the shared `FormField` already supports `required`. Check screens that use plain `<label>`).

---

## How every phase is built and checked

- Tests first (`node --test` for the API, Vitest for the web), then the smallest code that passes.
- Before calling a phase done: `npm test`, `npm run typecheck`, `npm run build`, and a screen check on http://localhost:5173 (`npm run dev:api:stable` and `npm run dev:web`).
- One combined security, correctness and React review per branch. A database review is added if Phase 3 needs a migration.
- **Always apply required migrations for the feature to work:** if any phase needs a new migration (`096+`) or depends on an unapplied existing migration, do not leave it unapplied. Ask Ethan for go-ahead, apply it with `npm run db:supabase -w @sti-library/api -- <filename>.sql` (public schema only), update `.cursor/agent-protocol.md` and `apps/api/src/core/schema-readiness.ts`, and verify the feature works end-to-end before marking the phase done.
- One branch per phase from `main`. No push, merge, deploy or live migration without Ethan's go-ahead.
- STI colors and plain-language wording rules (`agent.md`, `sti-vaadin-design-system`) apply to all new UI text.

## Open decisions for Ethan

1. **Sample data target:** live Supabase (tagged and removable) or a separate demo database?
2. **Row deletion:** preview only (recommended), or also removing a person from a saved roster?
3. **Student ID length:** confirm the digit range (recommended 6–15).
4. **Email:** accept only `@ormoc.sti.edu.ph` and `@ormoc.sti.edu`, or also keep the existing `@sti.edu` sign-in?
5. **Phase 7:** include the leftover PDF items in this round?
6. **Open service charges** found in Phase 0: settle them first, or leave them readable only?
