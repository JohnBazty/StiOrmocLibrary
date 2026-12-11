# Frontend Handoff & Backend Contract Requests — STI Ormoc Library Post-Defense Revisions

- **Owner:** Laptop 1 — Antigravity (Frontend & UI/UX)
- **Branch:** `revision/frontend`
- **Base Commit:** `b56651336b5f1e03837ceee49870722decae9b97`
- **Final Code Commit:** `3026c92c1bf00a67ad56d9c7c3fd3f4142b09420` (`3026c92`)
- **Owned Paths:** `apps/web/`, `docs/defense-revisions/frontend-handoff.md`
- **Synced Backend Contracts Read:**
  - `origin/revision/accounts-backend` (`e7e0b06`): `docs/defense-revisions/accounts-contract.md`
  - `origin/revision/operations-backend` (`75366d4`): `docs/defense-revisions/operations-contract.md`
- **Ready-for-Integration Status:** READY FOR INTEGRATION (Revisions 1–7 and 9–13 ready to integrate; Revision 8 informational confirmation email & authenticated retry ready, while official Terms & Conditions acknowledgment remains `BLOCKED — POLICY DECISION` pending owner-approved legal terms content/version and backend persistence)

---

## 1. Revision Status Summary (All 13 Revisions)

| # | Revision | Status | Notes |
|---|---|---|---|
| 1 | Library Users rename | `VERIFIED` | Renamed `Users` sidebar navigation label, breadcrumb links, admin core shortcut, and page headings to `Library Users` / `Library users` while preserving existing routes (`/librarian/users`, `/admin/users`), identifiers, and permissions. Updated affected navigation assertions in `AdminSidebarNavigation.test.tsx`, `PortalLayout.revisions.test.tsx`, and `core-shortcuts.test.ts`. |
| 2 | Imported-roster counts & filters | `IMPLEMENTED — INTEGRATION PENDING` | Distinguishes effective deduplicated semester roster count (`effective_roster_count`) from latest uploaded file row count; displays total imported, matching filters, `not_registered`, `registered_not_activated`, `activated`, and `inconsistent` counts; adds combined search, maintained Program/Strand, Year/Grade Level, Department, and Registration status filters with pagination reset and `AbortController` stale-response guard. |
| 3 | Unregistered students distinction & alert | `IMPLEMENTED — INTEGRATION PENDING` | Separates `not_registered`, `registered_not_activated`, and `activated` from enrollment status and account deactivation; enforces canonical combined Admin role mapping via `isLibraryAdminRole` (`Librarian` and legacy `Admin`, strictly excluding `Staff`, `Student`, and `Faculty`); auto-refreshes summary/roster counts on focus/visibilitychange and deep-links `Open roster` directly to `?registration_status=not_registered` (no automatic email reminders). |
| 4 | Academic dropdowns | `IMPLEMENTED — INTEGRATION PENDING` | Backed by authoritative `GET /api/v1/admin/{enrollment|faculty-enrollment}/academic-options` (`programs`, `strands`, `yearLevels`, `departments`, `facultyIdPrefix`). Enforces college-vs-SHS year-level filtering (`1st–4th Year` for College programs including `BSIT`/`BSTM`/`BSHM`; `Grade 11–12` for SHS strands), flags unlisted historical Student values, and supports non-blocking Faculty department entry when `departments` is empty (`[]`) or a new department is entered. |
| 5 | Required Ormoc school email | `IMPLEMENTED — INTEGRATION PENDING` | Enforces required `@ormoc.sti.edu.ph` / `@ormoc.sti.edu` email validation in Student and Faculty manual enrollment, late enrollment, and roster import preview/correction; blocks submissions with missing or invalid emails without generating placeholder emails. |
| 6 | Remove Sex field | `IMPLEMENTED — INTEGRATION PENDING` | Removed Sex / Gender columns and validation/template references from `RosterPreviewTable` and enrollment workflows without altering unrelated screens or deleting stored historical DB values. |
| 7 | Faculty ID format (`OMC12345`) | `IMPLEMENTED — INTEGRATION PENDING` | Enforced confirmed `OMC` prefix without separator (`OMC12345`) in `FacultyIdInput`, `campus-validation.ts`, enrollment forms, roster correction, registration, and login while collapsing pasted duplicate `OMC` prefixes and preserving leading zeroes. |
| 8 | Terms & activation confirmation | `BLOCKED — POLICY DECISION` | Informational activation email outcomes (`accepted`, `failed`, `not_configured`) and authenticated `POST /api/v1/auth/account-activation/resend-confirmation` (signed-in Student/Faculty session + CSRF cookie, **no body**, never submitting arbitrary school IDs or email addresses) are implemented and unit-tested. Official Terms & Conditions acknowledgment and portal gating remain blocked because no approved institutional Terms content/version or backend persistence endpoint exists (`terms: null`, `termsApprovalRequired: true`). Frontend does **not** treat fallback notices, local checkboxes, or confirmation email status as official terms acknowledgment, and removed the earlier 404/405 success fallback from `acceptTerms()`. |
| 9 | 7-day reservation window | `IMPLEMENTED — INTEGRATION PENDING` | Enforced 7 calendar days including today (`today` to `today + 6` in `Asia/Manila`) in `reservation-window.ts`, `ScheduleBorrowingForm.tsx`, and `CalendarDateButton.tsx`, respecting backend `dates`, `windowStart`/`windowEnd`, closures, and `semesterEnd` while disabling out-of-window dates and clearing stale selections. |
| 10 | Reservation queue fixes | `IMPLEMENTED — INTEGRATION PENDING` | Wired `AbortSignal` into `reservationApi.queue` and `AdminReservationQueuePage`, initialized filters from URL query params, added matching-request total count header, separated failed requests (`Retry` error recovery state) from true empty states in both `AdminReservationQueuePage` and `AdminScheduledBorrowing`, and preserved `Reservation` vs `CartHandover` queue separation. |
| 11 | Simplify book-copy selection | `IMPLEMENTED — INTEGRATION PENDING` | Hid `accessionNumber` and internal `barcode` from borrower-facing `ConfirmBookActionDialog`, `BookOverview` (for `Student`/`Faculty`), `BookCart`, and `BookCartDrawer` while keeping `accessionNumber` intact for Librarian/Staff inventory workflows; supports `conditionLabel` and `canBorrow`, distinguishes identical conditions by ordinal (`Good (Copy 1 of 2)`), filters unavailable copies, submits exact `copyId`, and reconciles stale cart selections on availability updates. |
| 12 | Overdue fine presentation | `IMPLEMENTED — INTEGRATION PENDING` | Added `normalizeFineBreakdown`, `formatPhp`, `formatManilaDate`, `formatManilaDateTime`, and shared `OverdueFineBreakdownCard` formatting backend cumulative open-hour + open-day breakdowns, cap adjustments, and on-time `₱0.00` status in `Asia/Manila` without client-side fine calculations; wired finalized breakdown dialogs into `AdminFinesPage`, `StudentFinesPage`, `BorrowingHistory`, and `AdminCirculationMonitor`. |
| 13 | Return preview & finalized breakdown | `IMPLEMENTED — INTEGRATION PENDING` | Updated `desk-circulation-api.ts` (`finePreview`, `fineReviewToken`, `ReturnCopyResult`, `409 DESK_RETURN_FINE_CHANGED` / `DESK_RETURN_STALE` error metadata) and `CirculationReturnDialog.tsx` with read-only estimated breakdown before confirmation, `Refresh preview`, `Reload preview` on stale errors, double-submit guard, zero mutation on open/refresh/cancel, and finalized post-return breakdown screen displaying the server-recorded return timestamp. |

---

## 2. Synchronized Backend Contracts

### Codex 1 (`revision/accounts-backend`, commit `e7e0b06`)
- **`GET /api/v1/admin/{enrollment|faculty-enrollment}/semesters/:id/roster`**: Consumes `page`, `q`, `program`, `department`, `year_level`, `account_status`, `registration_status`, `sort`; reads `rows`, `more`, `page`, `pageSize`, `totalPages`, `totalImported`, `filteredTotal`, `counts.{totalImported, filteredTotal, unregistered, registeredNotActivated, activated, inconsistent}`, and `filterOptions.{programs, yearLevels, departments}`.
- **`GET /api/v1/admin/{enrollment|faculty-enrollment}`**: Reads `effective_roster_count` per semester alongside `latest_roster.student_count`.
- **`GET /api/v1/admin/users/summary` & `/directory`**: Reads `unregistered_students`, `registered_not_activated_students`, `registration_semester_id`, and supports `registration_status`. Restricted to canonical Admin roles (`Librarian` and legacy `Admin`) via `isLibraryAdminRole`.
- **`GET /api/v1/admin/{enrollment|faculty-enrollment}/academic-options`**: Reads `{ programs, strands, yearLevels, departments, facultyIdPrefix }`, filtering Student year levels by College program (`1st–4th Year`) vs SHS strand (`Grade 11–12`), preserving `BSIT`/`BSTM`/`BSHM` compatibility, and allowing non-closed Faculty department entry when `departments` is empty (`[]`) or a new department is entered.
- **`POST /api/v1/auth/account-activation/complete` (and roster completion routes)**: Reads `confirmationEmail.{status, message, retryable}` truthfully (`accepted` = provider accepted, inbox delivery not confirmed; `failed` directs user to sign in and retry; `not_configured` displayed as informational).
- **`POST /api/v1/auth/account-activation/resend-confirmation`**: Called **only** when signed in as Student/Faculty (`ProfileAvatarPage`), using `credentials: 'include'` and `X-CSRF-Token`, with **no request body** (never sends `school_id` or recipient address).
- **`GET /api/v1/auth/account-activation` (`terms`, `termsApprovalRequired`)**: While `terms: null` / `termsApprovalRequired: true`, frontend displays an honest pending-approval notice with **no** acknowledgment checkbox and **no** call to `acceptTerms`. Once approved official Terms content/version and a server acknowledgment endpoint are published, `TermsAcknowledgmentCard` will automatically display the official scrollable terms, checkbox, and server-confirmed submission.

### Codex 2 (`revision/operations-backend`, commit `75366d4`)
- **`GET /api/v1/borrowing-schedules/dates` & `POST /api/v1/borrowing-schedules`**: Consumes `available`, `dates`, `semesterEnd`, `windowDays`, `windowStart`, `windowEnd`, `includesToday`, and surfaces server validation errors cleanly.
- **`GET /api/v1/admin/reservations`**: Consumes `{ items, pagination: { page, limit, total, pages } }` with `kind=Reservation | CartHandover` and optional `AbortSignal`.
- **`GET /api/v1/catalog/books/:titleId` & `POST /api/v1/borrow/submit-request`**: Uses `copy.canBorrow` (fallback `availability === 'Available'`) and `copy.conditionLabel` (fallback `copy.condition`) while submitting exact `copy_selections: Record<titleId, physicalCopyId>`.
- **`POST /api/v1/admin/circulation-desk/return-preview` & `/return`**: Reads `isOverdue`, `proposedReturnAt`, `previewGeneratedAt`, `finePreview`, `fineReviewToken`; sends `fineReviewToken`; handles `409 DESK_RETURN_FINE_CHANGED` and `DESK_RETURN_STALE` via `Reload preview`; displays finalized `returnedAt`, `fineAmount`, `fineId`, and `fineBreakdown`.
- **Fine & Loan Lists**: Reads optional `fineBreakdown` on `GET /api/v1/admin/fines`, `/api/v1/fines/me`, `/api/v1/borrowing/history`, and `/api/v1/admin/borrowing/monitor`.

---

## 3. Modified & Added Files (`apps/web/` + Handoff Only)

All 66 files modified or created relative to `b56651336b5f1e03837ceee49870722decae9b97`:

```text
apps/web/src/App.tsx
apps/web/src/components/CalendarDateButton.tsx
apps/web/src/features/auth/AuthenticationPages.test.tsx
apps/web/src/features/auth/LoginPage.tsx
apps/web/src/features/auth/ProtectedRoute.tsx
apps/web/src/features/auth/RegistrationPage.tsx
apps/web/src/features/auth/RosterRegistrationForm.tsx
apps/web/src/features/auth/TermsAcknowledgmentCard.tsx
apps/web/src/features/auth/TermsAcknowledgmentPage.tsx
apps/web/src/features/auth/auth-api.ts
apps/web/src/features/auth/auth-storage.ts
apps/web/src/features/catalog/BookCart.tsx
apps/web/src/features/catalog/BookCartDrawer.tsx
apps/web/src/features/catalog/BookCatalog.test.tsx
apps/web/src/features/catalog/BookCatalog.tsx
apps/web/src/features/catalog/BookOverview.tsx
apps/web/src/features/catalog/ConfirmBookActionDialog.tsx
apps/web/src/features/catalog/CopySelection.test.tsx
apps/web/src/features/catalog/book-cart-store.ts
apps/web/src/features/catalog/book-catalog-types.ts
apps/web/src/features/catalog/copy-selection.ts
apps/web/src/features/circulation/AdminCirculationMonitor.tsx
apps/web/src/features/circulation/BorrowingHistory.tsx
apps/web/src/features/circulation/CirculationReturnDialog.test.tsx
apps/web/src/features/circulation/CirculationReturnDialog.tsx
apps/web/src/features/circulation/desk-circulation-api.ts
apps/web/src/features/circulation/types.ts
apps/web/src/features/fines/AdminFinesPage.tsx
apps/web/src/features/fines/OverdueFineBreakdownCard.test.tsx
apps/web/src/features/fines/OverdueFineBreakdownCard.tsx
apps/web/src/features/fines/StudentFinesPage.test.tsx
apps/web/src/features/fines/StudentFinesPage.tsx
apps/web/src/features/fines/fine-breakdown-types.ts
apps/web/src/features/fines/types.ts
apps/web/src/features/reservations/AdminReservationQueuePage.test.tsx
apps/web/src/features/reservations/AdminReservationQueuePage.tsx
apps/web/src/features/reservations/AdminScheduledBorrowing.tsx
apps/web/src/features/reservations/ScheduleBorrowingForm.test.tsx
apps/web/src/features/reservations/ScheduleBorrowingForm.tsx
apps/web/src/features/reservations/borrowing-schedule-api.ts
apps/web/src/features/reservations/reservation-api.ts
apps/web/src/features/reservations/reservation-window.ts
apps/web/src/features/users/AcademicSelect.tsx
apps/web/src/features/users/AdminUsersPage.test.tsx
apps/web/src/features/users/AdminUsersPage.tsx
apps/web/src/features/users/EnrollmentPage.test.tsx
apps/web/src/features/users/EnrollmentPage.tsx
apps/web/src/features/users/FacultyDepartment.tsx
apps/web/src/features/users/FacultyIdInput.tsx
apps/web/src/features/users/LateEnrollment.test.tsx
apps/web/src/features/users/LateEnrollment.tsx
apps/web/src/features/users/ProfileAvatarPage.test.tsx
apps/web/src/features/users/ProfileAvatarPage.tsx
apps/web/src/features/users/RosterPreviewTable.tsx
apps/web/src/features/users/academic-options.ts
apps/web/src/features/users/enrollment-api.ts
apps/web/src/features/users/registration-status.ts
apps/web/src/features/users/users-api.ts
apps/web/src/layouts/AdminSidebarNavigation.test.tsx
apps/web/src/layouts/PortalLayout.revisions.test.tsx
apps/web/src/layouts/PortalLayout.tsx
apps/web/src/layouts/admin-navigation.ts
apps/web/src/layouts/core-shortcuts.test.ts
apps/web/src/layouts/core-shortcuts.ts
apps/web/src/lib/campus-validation.ts
docs/defense-revisions/frontend-handoff.md
```

---

## 4. Verification Results & Baseline Comparison (`3026c92`)

- **`npm run typecheck -w @sti-library/web`** (`tsc -b --pretty false`): **PASSED** (exit code `0`).
- **`npm run build -w @sti-library/web`** (`tsc -b && vite build`): **PASSED** (exit code `0`; `2119 modules transformed`, built in `3.36s`).
- **Focused Revision Suites (on `3026c92`):**
  - `npm test -w @sti-library/web -- src/features/auth src/features/users`: **15/15 test files passed, 72/72 tests passed** (includes authenticated confirmation-email retry with no body, pending vs official Terms behavior, canonical `Librarian`/`Admin` vs `Staff` alert gating, college-vs-SHS year-level filtering, and empty Faculty departments input).
  - `npm test -w @sti-library/web -- src/features/reservations/ScheduleBorrowingForm.test.tsx src/features/reservations/AdminReservationQueuePage.test.tsx src/features/catalog/CopySelection.test.tsx src/features/catalog/BookCatalog.test.tsx src/features/fines/OverdueFineBreakdownCard.test.tsx src/features/fines/StudentFinesPage.test.tsx src/features/circulation/CirculationReturnDialog.test.tsx`: **7/7 test files passed, 58/58 tests passed**.
  - `npm test -w @sti-library/web -- src/layouts/core-shortcuts.test.ts`: **2/3 passed** (including new `labels the Admin users shortcut as Library Users`); 1 pre-existing baseline failure on `'Library setup'` vs `'Library maintenance'`.
- **Exact Baseline Comparison (`b566513` vs `revision/frontend`):**
  - Unchanged baseline `b566513` (`accounts-contract.md` verification record): **960 total; 935 passed; 25 failed across 17 files**.
  - Full run on `revision/frontend` (`c492a9e`, before 5 additional passing tests added in `3026c92`): **971 total; 948 passed; 23 failed across 16 files** (zero introduced regressions; 2 fewer failures than baseline because hardcoded November 2026 schedule fixtures in `ScheduleBorrowingForm.test.tsx` and `BookCatalog.test.tsx` were fixed for the live 7-day Manila window).
  - All 16 remaining failing files are verified pre-existing baseline failures in untouched tests or unrelated pre-existing baseline label assertions (`core-shortcuts.test.ts` expecting `'Library setup'`, `AdminSidebarNavigation.test.tsx` expecting `'Library setup'`, `PortalLayout.revisions.test.tsx` expecting `'Library funds'`, `PortalLayout.adjustable.test.tsx` expecting `'Hide navigation sidebar'`, `UrgentCases.test.tsx`, `DeskScanInput.test.tsx`, `BulkImportCovers.test.tsx`, `CatalogMaintenanceViolationRules.test.tsx`, `CatalogMaintenanceArchive.test.tsx`, `UploadPreviews.test.tsx`, `AddMultipleCopiesModal.test.tsx`, `AutoCover.test.tsx`, `LibrarySchedulePage.test.tsx`, `AdminClearancePage.test.tsx`, `ClearanceScheduleEditor.test.tsx`, `CategoryManagementPage.test.tsx`).

---

## 5. Integration Instructions for Codex 2 (`revision/integration`)

1. Assemble `revision/integration` from common base `b56651336b5f1e03837ceee49870722decae9b97` and merge `origin/revision/frontend`, `origin/revision/accounts-backend` (`e7e0b06`), and `origin/revision/operations-backend`.
2. Ownership is clean: `revision/frontend` touches only `apps/web/` and `docs/defense-revisions/frontend-handoff.md`.
3. Revisions 1–7 and 9–13 are ready for end-to-end integration verification. Keep Revision 8 Terms acknowledgment withheld (`BLOCKED — POLICY DECISION`) until owner-approved Terms text/version and backend persistence/enforcement are added; informational activation confirmation emails and authenticated retry (`POST /api/v1/auth/account-activation/resend-confirmation`) are ready to verify end-to-end.
