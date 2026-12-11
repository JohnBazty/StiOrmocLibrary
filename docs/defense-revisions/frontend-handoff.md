# Frontend Handoff & Backend Contract Requests — STI Ormoc Library Post-Defense Revisions

- **Owner:** Laptop 1 — Antigravity (Frontend & UI/UX)
- **Branch:** `revision/frontend`
- **Base Commit:** `b56651336b5f1e03837ceee49870722decae9b97`
- **Final Commit:** *(in progress — initial coordination publication)*
- **Owned Paths:** `apps/web/`, `docs/defense-revisions/frontend-handoff.md`
- **Ready-for-Integration Status:** IN PROGRESS (Initial Contract Published)

---

## 1. Existing Behavior & Root-Cause Summary (Observed in Baseline `b566513`)

1. **Rev 1 (Library Users):** Sidebar navigation (`admin-navigation.ts`, `PortalLayout.tsx`), breadcrumbs (`EnrollmentPage.tsx`), and `AdminUsersPage.tsx` still use `"Users"`, `"Back to users"`, or lowercase `"Library users"`.
2. **Rev 2 (Roster Counts & Filters):** `GET /api/v1/admin/enrollment/semesters/:id/roster` returns only `{ rows, more, page, archived }` (up to 50 rows) with no `totalImported`, `filteredTotal`, `totalPages`, or registration breakdown counts. `EnrollmentPage.tsx` uses a free-text input for Program/Department and lacks `effective_roster_count` vs `latest_roster.student_count` distinction.
3. **Rev 3 (Unregistered Students):** Roster rows only expose `account_id` (`Account linked` vs `No account yet`), without distinguishing `Not registered` vs `Registered (not activated)` vs `Activated`. `UserAccountTotals.tsx` / `GET /api/v1/admin/users/summary` does not include `unregistered_students` or `registered_not_activated_students`.
4. **Rev 4 (Academic Dropdowns):** `LateEnrollment.tsx`, `RosterPreviewTable.tsx` inline editor, and `FacultyDepartment.tsx` use free-text `<input>` fields for Program/Strand, Year/Grade Level, and Department instead of maintained system options.
5. **Rev 5 (Required Ormoc Email):** `LateEnrollment.tsx` labels email as `Ormoc school email (optional)` and omits `required`; `enrollment-parser.ts` emits only warnings (allowing import) for missing/non-Ormoc student emails; `RosterPreviewTable.tsx` explicitly tells staff `"can still be imported"`.
6. **Rev 6 (Remove Sex):** Baseline `enrollment-parser.ts` and `LateEnrollment.tsx` do not collect `Sex`, though uploaded spreadsheets may still contain a `Sex`/`Gender` column which `RosterPreviewTable.tsx` renders verbatim from `sheet.headings`/`row.cells`.
7. **Rev 7 (Faculty ID Format):** `enrollment-parser.ts` enforces `/^OMC[A-Z0-9._-]{1,47}$/` (`OMC` prefix, no separator). `LateEnrollment.tsx`, `RosterPreviewTable.tsx`, and `RosterRegistrationForm.tsx` require users to type `OMC` manually instead of auto-prefixing and de-duplicating pasted IDs.
8. **Rev 8 (Terms & Activation):** `RosterRegistrationForm.tsx` proceeds directly from OTP verification to password creation and redirects immediately to `/login?registered` with no Terms & Conditions acknowledgment and no confirmation email status/retry feedback.
9. **Rev 9 (7-Day Reservation Window):** `borrowing-schedule-calendar.ts` (`scheduleDates`) returns open dates up to 200 days until semester end, and `ScheduleBorrowingForm.tsx` displays contradictory captions (`"next seven open days"` vs `"through <semesterEnd>, the end of this semester"`).
10. **Rev 10 (Reservation Queue):** `AdminReservationQueuePage.tsx` does not forward `AbortSignal` to `reservationApi.queue`, does not sync initial filters with URL params, and renders `<EmptyState title="No active reservations." />` even when `query.error` is non-null and `items.length === 0`. Also check backend `reservation-query.repository.ts` INNER JOINs (`users`, `roles`, `materials`) in case valid reservations have null `material_id` or different `request_kind`.
11. **Rev 11 (Book-Copy Selection):** `ConfirmBookActionDialog.tsx`, `BookOverview.tsx`, `BookCart.tsx`, and `BookCartDrawer.tsx` display `accessionNumber` and `barcode` to borrowers instead of copy condition/quality.
12. **Rev 12 (Overdue Fine Computation):** `fine-calculator.ts` caps due-day hourly fines at `dailyRate` and replaces them with `days * dailyRate` on later days instead of cumulative hourly + daily charges.
13. **Rev 13 (Return Preview):** `POST /api/v1/admin/circulation-desk/return-preview` returns only `{ kind, id, title, barcode, condition, borrower, dueAt, status }` without overdue status or itemized fine preview, and `POST /api/v1/admin/circulation-desk/return` does not return the itemized finalized breakdown for display.

---

## 2. Required Backend Contracts — Codex 1 (`revision/accounts-backend`)

> All additions should be backward-compatible with baseline responses so existing endpoints keep working until integration.

### Revision 2 — Roster Counts & Filters
- **`GET /api/v1/admin/enrollment/semesters/:id/roster`** and **`GET /api/v1/admin/faculty-enrollment/semesters/:id/roster`**
  - **Accepted query params:** `page`, `q`, `program`, `department`, `year_level`, `account_status`, `registration_status` (`not_registered | registered_not_activated | activated`), `sort`.
  - **Requested additive response fields inside `data`:**
    ```json
    {
      "rows": [...],
      "more": false,
      "page": 1,
      "pageSize": 50,
      "totalPages": 3,
      "totalImported": 120,
      "filteredTotal": 42,
      "archived": false,
      "counts": {
        "totalImported": 120,
        "filteredTotal": 42,
        "unregistered": 18,
        "registeredNotActivated": 4,
        "activated": 98
      },
      "filterOptions": {
        "programs": ["BSIT", "BSCS"],
        "yearLevels": ["Grade 11", "Grade 12", "1st Year", "2nd Year", "3rd Year", "4th Year"],
        "departments": ["IT", "GE"]
      }
    }
    ```
- **`GET /api/v1/admin/enrollment/semesters` (overview)** & **`/faculty-enrollment/semesters`**:
  - Request additive `effective_roster_count?: number` on each semester row to distinguish the effective deduplicated semester roster from `latest_roster.student_count` (rows in the latest file).

### Revision 3 — Registration Status Distinction & Unregistered Count
- **Roster rows & `GET /api/v1/admin/users/directory` rows:**
  - Add `registration_status?: 'not_registered' | 'registered_not_activated' | 'activated'`, `enrollment_status?: string | null`, and `school_email?: string | null`.
  - Support `registration_status` query filter on both roster and users directory endpoints (while keeping `account_status=Not registered` working).
- **`GET /api/v1/admin/users/summary`:**
  - Add optional `unregistered_students?: number` and `registered_not_activated_students?: number`.

### Revision 4 — Maintained Academic Options
- **Optional endpoint:** `GET /api/v1/admin/enrollment/academic-options` (and `/faculty-enrollment/academic-options`)
  - Response `data`: `{ programs: string[], strands?: string[], yearLevels: string[], departments: string[] }`.
  - Frontend falls back to `/api/public/catalog/options` + `/api/v1/admin/users/programs` + maintained year levels `['Grade 11', 'Grade 12', '1st Year', '2nd Year', '3rd Year', '4th Year']` when this endpoint is not present.
- Validate selections on manual/late enrollment & inline preview overrides while preserving/flagging historical values on existing records.

### Revision 5 — Required Ormoc School Email
- Enforce required `@ormoc.sti.edu.ph` / `@ormoc.sti.edu` email as a blocking `error` (not `warning`) for both Student and Faculty in:
  - `POST /api/v1/admin/enrollment/semesters/:id/late-enrollment/review` & `/late-enrollment`
  - `POST /api/v1/admin/enrollment/semesters/:id/roster/preview` & `/roster`
  - Same for `/api/v1/admin/faculty-enrollment/...`
- Expected validation error code: `422` (`ROSTER_ROWS_INVALID` / `VALIDATION_ERROR` with row/field message).

### Revision 6 — Remove Sex from Enrollment
- Omit `Sex` from any backend-generated CSV/XLSX enrollment templates and required-field checks while keeping existing DB columns intact.

### Revision 7 — Faculty ID Format
- Confirm canonical format across enrollment, import, activation, and login. Baseline `enrollment-parser.ts` uses `^OMC[A-Z0-9._-]{1,47}$` (`OMC` prefix, no separator, preserving leading zeroes such as `OMC00123`).

### Revision 8 — Terms & Conditions and Activation Confirmation
- **`GET /api/v1/auth/account-activation`** (and roster registration status endpoints):
  - Optional additive field:
    ```json
    {
      "enabled": true,
      "open": true,
      "terms": {
        "version": "2026-12",
        "title": "STI College Ormoc Library Account Terms & Conditions",
        "content": "...",
        "effectiveDate": "2026-12-11",
        "timing": "before_complete"
      }
    }
    ```
- **`POST /api/v1/auth/account-activation/complete`** (and `/roster-registration/complete`, `/faculty-roster-registration/complete`):
  - **Request accepts additive fields:** `terms_accepted?: boolean`, `terms_version?: string`.
  - **Validation error if missing when required:** `422` (`TERMS_ACCEPTANCE_REQUIRED`).
  - **Response additive field:**
    ```json
    {
      "status": "Active",
      "schoolId": "02000123456",
      "role": "Student",
      "confirmationEmail": {
        "status": "sent",
        "message": "Activation confirmation email sent.",
        "retryable": false
      }
    }
    ```
    Allowed `confirmationEmail.status`: `'queued' | 'accepted' | 'sent' | 'failed' | 'not_configured'`.
- **Optional retry endpoint:** `POST /api/v1/auth/account-activation/resend-confirmation` with `{ school_id }` returning `{ confirmationEmail }`.

---

## 3. Required Backend Contracts — Codex 2 (`revision/operations-backend`)

### Revision 9 — Seven-Day Reservation Window
- **`GET /api/v1/borrowing-schedules/dates`**
  - Enforce the 7-day open-window / calendar-day rule on the backend and return additive metadata:
    ```json
    {
      "available": true,
      "dates": ["2026-12-12", "2026-12-14", "..."],
      "windowDays": 7,
      "windowStart": "2026-12-12",
      "windowEnd": "2026-12-18",
      "includesToday": false,
      "semesterEnd": "2026-12-31",
      "guidance": "Choose an open library day within the next 7 days."
    }
    ```
- **`POST /api/v1/borrowing-schedules`**
  - Reject out-of-window / closed dates with `422` (`SCHEDULE_OUTSIDE_WINDOW` / `SCHEDULE_PICKUP_CLOSED`).

### Revision 10 — Reservation Queue
- **`GET /api/v1/admin/reservations`**
  - Ensure valid reservations with `request_kind = 'Reservation'` are never dropped by `INNER JOIN materials` or `reservation_status` filtering, and return `{ items, pagination: { page, limit, total, pages } }` accurately.

### Revision 11 — Book-Copy Selection
- Keep `physical_copy_id` (`copyId`), `condition`, `shelf`, `availability`, `deweyCode` in `GET /api/public/catalog/titles/:id` and `copySelections: Record<titleId, physicalCopyId>` in `POST /api/v1/circulation/cart/submit`. Frontend hides `accessionNumber` and `barcode` in borrower selection UI.

### Revisions 12 & 13 — Cumulative Overdue Fine & Return Preview
- Shared `OverdueFineBreakdown` payload shape (both camelCase and snake_case supported by frontend normalizer, camelCase preferred):
  ```json
  {
    "currency": "PHP",
    "mode": "estimated",
    "isOverdue": true,
    "dueAt": "2026-12-16T08:59:00+08:00",
    "evaluatedAt": "2026-12-17T09:50:00+08:00",
    "hourlyRate": 2,
    "dailyRate": 10,
    "maximumFine": 500,
    "totalBillableHours": 13,
    "hourlySubtotal": 26,
    "billableDays": 1,
    "dailySubtotal": 10,
    "combinedBeforeCap": 36,
    "capAdjustment": 0,
    "capApplied": false,
    "finalAmount": 36,
    "hourlyByDate": [
      {
        "date": "2026-12-16",
        "operatingHours": "08:00–19:00",
        "billableMinutes": 601,
        "billableHours": 11,
        "rate": 2,
        "subtotal": 22
      },
      {
        "date": "2026-12-17",
        "operatingHours": "08:00–19:00",
        "billableMinutes": 110,
        "billableHours": 2,
        "rate": 2,
        "subtotal": 4
      }
    ],
    "notes": null
  }
  ```
- **`POST /api/v1/admin/circulation-desk/return-preview`**
  - Must be strictly read-only (no return, no fine creation).
  - Return existing fields plus: `isOverdue: boolean`, `proposedReturnAt: string`, `previewGeneratedAt: string`, `finePreview: OverdueFineBreakdown`.
- **`POST /api/v1/admin/circulation-desk/return`**
  - Handle stale loan / duplicate return safely (`409 DESK_RETURN_STALE`).
  - Return existing fields plus: `returnedAt: string`, `fineId?: number | null`, `fineAmount?: number | null`, `fineBreakdown?: OverdueFineBreakdown | null`.
- **Fine & Loan Detail Views:**
  - Include `fineBreakdown?: OverdueFineBreakdown | null` on items returned by:
    - `GET /api/v1/admin/fines` & `GET /api/v1/fines/me` (or support `GET /api/v1/admin/fines/:fineId/breakdown` & `GET /api/v1/fines/:fineId/breakdown`)
    - `GET /api/v1/borrowing/history` & `GET /api/v1/admin/borrowing/monitor`

---

## 4. Pending Business Decisions (Consolidated for Project Owner)

| Revision | Decision Needed | Current Safe Frontend Behavior |
|---|---|---|
| **Rev 3** | Unregistered student alert recipients, delivery method (in-app vs automated email), and timing. | Visible in-app administrative alert on Library Users & Enrollment Roster with one-click filter. No automatic emails sent. |
| **Rev 7** | Confirm canonical Faculty ID format (`OMC` prefix vs suffix, separator or none). | Follows existing backend rule `^OMC[A-Z0-9._-]{1,47}$` (`OMC` prefix, no separator, preserves leading zeroes). |
| **Rev 8** | Official institutional Terms & Conditions text/version, acknowledgment timing, and whether confirmation email is final notice or requires extra verification. | Displays backend-provided terms when supplied; otherwise requires acknowledgment of institutional policy notice without fabricating official legal text; accurately distinguishes email states (`sent`, `queued`, `accepted`, `failed`). |
| **Rev 9** | Exact 7-day window definition (pickup date vs expiration, whether today counts, 7 calendar days vs 7 open library days). | Prefers backend-supplied `dates` and `windowStart`/`windowEnd`/`guidance`; caps client fallback display to 7 open dates if backend returns semester-wide dates. |

---

## 5. Revision Status Tracker

| # | Revision | Status | Notes |
|---|---|---|---|
| 1 | Library Users rename | IN PROGRESS | — |
| 2 | Imported-roster counts & filters | IN PROGRESS | — |
| 3 | Identify unregistered students | IN PROGRESS | — |
| 4 | Academic dropdowns | IN PROGRESS | — |
| 5 | Required Ormoc school email | IN PROGRESS | — |
| 6 | Remove Sex field | IN PROGRESS | — |
| 7 | Auto-format Faculty IDs (`OMC`) | IN PROGRESS | — |
| 8 | Terms & activation confirmation | IN PROGRESS | — |
| 9 | 7-day reservation window | IN PROGRESS | — |
| 10 | Fix reservation queue | IN PROGRESS | — |
| 11 | Simplify book-copy selection | IN PROGRESS | — |
| 12 | Overdue fine presentation | IN PROGRESS | — |
| 13 | Return preview & finalized breakdown | IN PROGRESS | — |
