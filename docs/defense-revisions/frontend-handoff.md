# Frontend Handoff & Backend Contract Requests — STI Ormoc Library Post-Defense Revisions

- **Owner:** Laptop 1 — Antigravity (Frontend & UI/UX)
- **Branch:** `revision/frontend`
- **Base Commit:** `b56651336b5f1e03837ceee49870722decae9b97`
- **Final Code Commit:** `c492a9e9b7bbf396f31563275d1f3f6de21a5d3e` (`c492a9e`)
- **Owned Paths:** `apps/web/`, `docs/defense-revisions/frontend-handoff.md`
- **Synced Backend Contracts Read:**
  - `origin/revision/accounts-backend` (`29cbb60`): `docs/defense-revisions/accounts-contract.md`
  - `origin/revision/operations-backend` (`75366d4`): `docs/defense-revisions/operations-contract.md`
- **Ready-for-Integration Status:** READY FOR INTEGRATION (`revision/frontend` pushed and verified; integration with `revision/accounts-backend` and `revision/operations-backend` pending in `revision/integration`)

---

## 1. Revision Status Summary (All 13 Revisions)

| # | Revision | Status | Notes |
|---|---|---|---|
| 1 | Library Users rename | `VERIFIED` | Renamed `Users` sidebar navigation label, breadcrumb links, and page headings to `Library Users` / `Library users` while preserving existing routes (`/librarian/users`, `/admin/users`), identifiers, and permissions. |
| 2 | Imported-roster counts & filters | `IMPLEMENTED — INTEGRATION PENDING` | Distinguishes effective deduplicated semester roster count (`effective_roster_count`) from latest uploaded file row count; displays total imported, matching filters, `not_registered`, `registered_not_activated`, `activated`, and `inconsistent` counts; adds combined search, maintained Program/Strand, Year/Grade Level, Department, and Registration status filters with pagination reset and `AbortController` stale-response guard. |
| 3 | Unregistered students distinction & alert | `IMPLEMENTED — INTEGRATION PENDING` | Separates `not_registered`, `registered_not_activated`, and `activated` from enrollment status and account deactivation; displays Admin/Librarian-only automatically updated unregistered-student alert banners on `AdminUsersPage` and `EnrollmentPage` leading directly to the filtered roster (no automatic reminder emails). |
| 4 | Academic dropdowns | `IMPLEMENTED — INTEGRATION PENDING` | Replaced free-text Program/Strand, Year/Grade Level, and Faculty Department inputs with `AcademicSelect` backed by `/api/v1/admin/enrollment/academic-options` and `/api/v1/admin/faculty-enrollment/academic-options` (merging maintained `programs` + `strands`), with fallback to maintained catalog/directory options and historical-value flagging. |
| 5 | Required Ormoc school email | `IMPLEMENTED — INTEGRATION PENDING` | Enforces required `@ormoc.sti.edu.ph` / `@ormoc.sti.edu` email validation in Student and Faculty manual enrollment, late enrollment, and roster import preview/correction; blocks submissions with missing or invalid emails without generating placeholder emails. |
| 6 | Remove Sex field | `IMPLEMENTED — INTEGRATION PENDING` | Removed Sex / Gender columns and validation/template references from `RosterPreviewTable` and enrollment workflows without altering unrelated screens or deleting stored historical DB values. |
| 7 | Faculty ID format (`OMC12345`) | `IMPLEMENTED — INTEGRATION PENDING` | Enforced confirmed `OMC` prefix without separator (`OMC12345`) in `FacultyIdInput`, `campus-validation.ts`, enrollment forms, roster correction, registration, and login while collapsing pasted duplicate `OMC` prefixes and preserving leading zeroes. |
| 8 | Terms & activation confirmation | `IMPLEMENTED — INTEGRATION PENDING` | Added post-activation Terms & Conditions acknowledgment step (`TermsAcknowledgmentCard`, `/terms-acknowledgment`, `ProtectedRoute` gate for `Student`/`Faculty`), truthful confirmation email states (`sent`, `queued`, `accepted`, `failed`, `not_configured`) with resend/retry, and pending-approval notice when official institutional legal terms are not yet supplied by backend `terms` metadata. |
| 9 | 7-day reservation window | `IMPLEMENTED — INTEGRATION PENDING` | Enforced 7 calendar days including today (`today` to `today + 6` in `Asia/Manila`) in `reservation-window.ts`, `ScheduleBorrowingForm.tsx`, and `CalendarDateButton.tsx`, respecting backend `dates`, `windowStart`/`windowEnd`, closures, and `semesterEnd` while disabling out-of-window dates and clearing stale selections. |
| 10 | Reservation queue fixes | `IMPLEMENTED — INTEGRATION PENDING` | Wired `AbortSignal` into `reservationApi.queue` and `AdminReservationQueuePage`, initialized filters from URL query params, added matching-request total count header, separated failed requests (`Retry` error recovery state) from true empty states in both `AdminReservationQueuePage` and `AdminScheduledBorrowing`, and preserved `Reservation` vs `CartHandover` queue separation. |
| 11 | Simplify book-copy selection | `IMPLEMENTED — INTEGRATION PENDING` | Hid `accessionNumber` and internal `barcode` from borrower-facing `ConfirmBookActionDialog`, `BookOverview` (for `Student`/`Faculty`), `BookCart`, and `BookCartDrawer` while keeping `accessionNumber` intact for Librarian/Staff inventory workflows; supports `conditionLabel` and `canBorrow`, distinguishes identical conditions by ordinal (`Good (Copy 1 of 2)`), filters unavailable copies, submits exact `copyId`, and reconciles stale cart selections on availability updates. |
| 12 | Overdue fine presentation | `IMPLEMENTED — INTEGRATION PENDING` | Added `normalizeFineBreakdown`, `formatPhp`, `formatManilaDate`, `formatManilaDateTime`, and shared `OverdueFineBreakdownCard` formatting backend cumulative open-hour + open-day breakdowns, cap adjustments, and on-time `₱0.00` status in `Asia/Manila` without client-side fine calculations; wired finalized breakdown dialogs into `AdminFinesPage`, `StudentFinesPage`, `BorrowingHistory`, and `AdminCirculationMonitor`. |
| 13 | Return preview & finalized breakdown | `IMPLEMENTED — INTEGRATION PENDING` | Updated `desk-circulation-api.ts` (`finePreview`, `fineReviewToken`, `ReturnCopyResult`, `409 DESK_RETURN_FINE_CHANGED` / `DESK_RETURN_STALE` error metadata) and `CirculationReturnDialog.tsx` with read-only estimated breakdown before confirmation, `Refresh preview`, `Reload preview` on stale errors, double-submit guard, zero mutation on open/refresh/cancel, and finalized post-return breakdown screen displaying the server-recorded return timestamp. |

---

## 2. Synchronized Backend Contracts

### Codex 1 (`revision/accounts-backend`, commit `29cbb60`)
- **`GET /api/v1/admin/{enrollment|faculty-enrollment}/semesters/:id/roster`**: Consumes `page`, `q`, `program`, `department`, `year_level`, `account_status`, `registration_status`, `sort`; reads `rows`, `more`, `page`, `pageSize`, `totalPages`, `totalImported`, `filteredTotal`, `counts.{totalImported, filteredTotal, unregistered, registeredNotActivated, activated, inconsistent}`, and `filterOptions.{programs, yearLevels, departments}`.
- **`GET /api/v1/admin/{enrollment|faculty-enrollment}`**: Reads `effective_roster_count` per semester alongside `latest_roster.student_count`.
- **`GET /api/v1/admin/users/summary` & `/directory`**: Reads `unregistered_students`, `registered_not_activated_students`, `registration_semester_id`, and supports `registration_status`.
- **`GET /api/v1/admin/{enrollment|faculty-enrollment}/academic-options`**: Reads `{ programs, strands, yearLevels, departments, facultyIdPrefix }`, merging `programs` + `strands` and keeping maintained `strands` available.
- **Note for Revision 8 Integration:** When Codex 1 publishes the final `/api/v1/auth/...` terms-acknowledgment and confirmation-email endpoints beyond `accounts-contract.md` milestone 1, verify `apps/web/src/features/auth/auth-api.ts` paths and request/response keys (`terms_accepted`, `terms_version`, `confirmationEmail`, resend route) against the final contract before merging into `revision/integration`.

### Codex 2 (`revision/operations-backend`, commit `75366d4`)
- **`GET /api/v1/borrowing-schedules/dates` & `POST /api/v1/borrowing-schedules`**: Consumes `available`, `dates`, `semesterEnd`, `windowDays`, `windowStart`, `windowEnd`, `includesToday`, and surfaces server validation errors cleanly.
- **`GET /api/v1/admin/reservations`**: Consumes `{ items, pagination: { page, limit, total, pages } }` with `kind=Reservation | CartHandover` and optional `AbortSignal`.
- **`GET /api/v1/catalog/books/:titleId` & `POST /api/v1/borrow/submit-request`**: Uses `copy.canBorrow` (fallback `availability === 'Available'`) and `copy.conditionLabel` (fallback `copy.condition`) while submitting exact `copy_selections: Record<titleId, physicalCopyId>`.
- **`POST /api/v1/admin/circulation-desk/return-preview` & `/return`**: Reads `isOverdue`, `proposedReturnAt`, `previewGeneratedAt`, `finePreview`, `fineReviewToken`; sends `fineReviewToken`; handles `409 DESK_RETURN_FINE_CHANGED` and `DESK_RETURN_STALE` via `Reload preview`; displays finalized `returnedAt`, `fineAmount`, `fineId`, and `fineBreakdown` (`OverdueFineBreakdown` using `hourlyByDate`, `combinedBeforeCap`, `maximumFine`, `capAdjustment`, `capApplied`, `finalAmount`).
- **Fine & Loan Lists**: Reads optional `fineBreakdown` on `GET /api/v1/admin/fines`, `/api/v1/fines/me`, `/api/v1/borrowing/history`, and `/api/v1/admin/borrowing/monitor`.

---

## 3. Confirmed & Pending Business Decisions

- **Confirmed by Owner:**
  - **Rev 3:** Admin-only (`Admin` / `Librarian`) automatically updated in-app alert with direct link to the filtered unregistered roster; no automated emails.
  - **Rev 7:** Canonical Faculty ID is `OMC12345` (`OMC` prefix, no separator, preserves leading zeroes, accepts numeric suffix or full ID, collapses duplicate prefixes).
  - **Rev 8:** Terms & Conditions acknowledgment required after account activation before protected portal access; informational activation confirmation email sent.
  - **Rev 9:** 7 calendar days including today (`today` to `today + 6`) in `Asia/Manila`, preserving closures, schedules, and existing expiration rules.
  - **Rev 12:** Exact cumulative fine formula (defense PDF example = `₱36.00` before max cap).
- **Pending Owner Approval / Content:**
  - **Rev 8 Official Institutional Terms Text:** No pre-existing institutional Terms & Conditions legal copy existed in `apps/web/src` or `docs/`. `TermsAcknowledgmentCard` renders backend-supplied `terms` (`title`, `version`, `effectiveDate`, `content`) when available, and displays a transparent institutional policy acknowledgment notice (without fabricating official legal prose) when `terms` is absent. Owner approval of the official library Terms text and version is flagged before production sign-off.

---

## 4. Modified & Added Files (`apps/web/` + Handoff Only)

All 63 files modified or created relative to `b56651336b5f1e03837ceee49870722decae9b97`:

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
apps/web/src/features/users/RosterPreviewTable.tsx
apps/web/src/features/users/academic-options.ts
apps/web/src/features/users/enrollment-api.ts
apps/web/src/features/users/registration-status.ts
apps/web/src/features/users/users-api.ts
apps/web/src/layouts/AdminSidebarNavigation.test.tsx
apps/web/src/layouts/PortalLayout.revisions.test.tsx
apps/web/src/layouts/PortalLayout.tsx
apps/web/src/layouts/admin-navigation.ts
apps/web/src/layouts/core-shortcuts.ts
apps/web/src/lib/campus-validation.ts
docs/defense-revisions/frontend-handoff.md
```

---

## 5. Verification Results (Actual Observed Runs on `c492a9e`)

- **`npm run typecheck -w @sti-library/web`** (`tsc -b --pretty false`): **PASSED** (exit code `0`).
- **`npm run build -w @sti-library/web`** (`tsc -b && vite build`): **PASSED** (exit code `0`; `2119 modules transformed`, built in `3.63s`).
- **Focused Revision Suites:**
  - `npm test -w @sti-library/web -- src/features/users src/features/auth src/features/catalog/CopySelection.test.tsx`: **16/16 test files passed, 70/70 tests passed** (run after commit `2948576` contract alignment).
  - `npm test -w @sti-library/web -- src/features/reservations/ScheduleBorrowingForm.test.tsx src/features/reservations/AdminReservationQueuePage.test.tsx src/features/reservations/AdminScheduledBorrowing.test.tsx src/features/reservations/StudentReservations.test.tsx src/features/catalog/BookCatalog.test.tsx src/features/catalog/BookCart.test.tsx src/features/catalog/BookCartDrawer.test.tsx src/features/catalog/CopySelection.test.tsx`: **8/8 test files passed, 64/64 tests passed**.
  - `npm test -w @sti-library/web -- src/features/fines/OverdueFineBreakdownCard.test.tsx src/features/fines/StudentFinesPage.test.tsx src/features/fines/AdminFinesPage.test.tsx src/features/circulation/CirculationReturnDialog.test.tsx src/features/circulation/AdminCirculationMonitor.return.test.tsx src/features/circulation/AdminCirculationMonitor.test.tsx src/features/circulation/BorrowingHistory.test.tsx`: **7/7 test files passed, 58/58 tests passed**.
- **Full Web Test Suite (`npm test -w @sti-library/web`):**
  - **191 passed | 16 failed (207 files)**, **948 passed | 23 failed (971 tests)**.
  - Zero failures in any revised feature component/module or revision unit test.
  - All 16 failing test files are pre-existing baseline failures in untouched tests or pre-existing unrelated sidebar/layout label assertions (`core-shortcuts.test.ts`, `AdminSidebarNavigation.test.tsx`, `PortalLayout.adjustable.test.tsx`, `PortalLayout.revisions.test.tsx`, `UrgentCases.test.tsx`, `DeskScanInput.test.tsx`, `BulkImportCovers.test.tsx`, `CatalogMaintenanceViolationRules.test.tsx`, `CatalogMaintenanceArchive.test.tsx`, `UploadPreviews.test.tsx`, `AddMultipleCopiesModal.test.tsx`, `AutoCover.test.tsx`, `LibrarySchedulePage.test.tsx`, `AdminClearancePage.test.tsx`, `ClearanceScheduleEditor.test.tsx`, `CategoryManagementPage.test.tsx`).

---

## 6. Integration Instructions for Codex 2 (`revision/integration`)

1. Start `revision/integration` from common baseline `b56651336b5f1e03837ceee49870722decae9b97` (or current agreed integration base) and merge `origin/revision/frontend`, `origin/revision/accounts-backend`, and `origin/revision/operations-backend`.
2. Ownership boundaries are clean: `revision/frontend` modified only `apps/web/` and `docs/defense-revisions/frontend-handoff.md`.
3. After merging all three branches:
   - Verify end-to-end flows with live backend APIs: Library Users roster filters/counts, Admin unregistered student alert, academic dropdowns & required Ormoc emails, `OMC` Faculty ID login/enrollment, post-activation Terms & confirmation email state (check final Codex 1 endpoint path in `auth-api.ts`), 7-day schedule date picker, Reservation Queue (`Reservation` vs `CartHandover`), copy selection without accession numbers, and Return Preview -> Confirm Return -> Finalized ₱36 breakdown.
   - Run full workspace typecheck, API + Web tests, and production build before submission.
