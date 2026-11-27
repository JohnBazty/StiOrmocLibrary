# Sir Gerzon Revisions — 3-Phase Implementation Plan (Excluding Student Roster Option 2)

- **Date created:** 2026-11-28
- **Date last updated:** 2026-11-28
- **Status:** `inprogress` (Phase 1 active on branch `feat/sir-gerzon-revisions-phase-1`)
- **Source:** Sir Gerzon Revisions PDF (3 pages, 2026-11-28)
- **Explicit Exclusion (per Ethan's instruction):** *Suggestion for import students — Second option* ("At the end of each semester, all student accounts must be automatically deactivated. When a new semester is created and the updated roster is uploaded, the system should cross-reference the new roster against previously deactivated accounts. Only returning students listed on the new roster may be reactivated; students absent from the new roster must remain deactivated and must not receive an activation code via Outlook email if ever user tries to activate account") is **excluded** from this plan; *First option (Automatic year-level promotion)* is included in Phase 3.
- **Migrations tracker (from `.cursor/agent-protocol.md`):** Latest applied migration is **`088_violation_warnings_any_number.sql`** (2026-11-25); next available migration number is **`089`**. Any schema changes in Phases 2 and 3 will be allocated sequentially starting at **`089`** only when approved for building.

---

## Why

Sir Gerzon's 3-page defense/review revision list covers catalog registration, book importing, post-save copy inventory, borrowing limits per book, user catalog/cart experience, offline transaction caching, borrow & return desk separation, attendance purpose maintenance and no-mobile fallback, event scheduling boundaries, grace periods, full-only payments, lost-book archiving, audit log pagination, tooltips, and quick-action command palette shortcuts.

To keep each step safe, testable, and aligned with our repository rules (`AGENTS.md`, `agent.md`, and `.cursor/agent-protocol.md`), all requested revisions (except the excluded Second Option for student imports) are divided into **3 phases ordered by architectural dependency and schema risk**:

1. **Phase 1 — UI/UX Cleanups, Bug Fixes, Table Layouts & Form Reordering (No Schema Migrations)**
2. **Phase 2 — Catalog API Auto-Populate, Specific Import Validation, Post-Save Copy Inventory & Interactive Cart / Quick Actions (Additive Catalog & Inventory Schema)**
3. **Phase 3 — System Maintenance Policies, Attendance Purpose & No-Mobile Workaround, Event Lifecycle, Student Promotion & Offline Caching (Additive Policy & Operations Schema)**

---

## Pre-Implementation Answers & Defense Readiness (Sir Gerzon's General Comments)

Before or alongside the three coding phases, the following three items from *"Comments/Questions ni sir"* are addressed as defense-readiness deliverables:

1. **Concurrency ("Always consider multiple users handling the same function, can it handle at the same time?")**
   - **Current architecture:** Postgres row-level locking (`SELECT ... FOR UPDATE`), advisory transaction locks (`pg_advisory_xact_lock`), optimistic concurrency (`row_version`), and idempotent request receipts (`circulation_scan_receipts`, `attendance_scan_receipts`, `request_key` on payments) already serialize concurrent checkouts, copy assignments, barcode sequences, and payments.
   - **Action in plan:** Every new mutation across Phases 1–3 will continue using explicit Postgres transactions, `FOR UPDATE` row locks, and concurrency tests simulating simultaneous requests.
2. **Ready-made defense accounts ("Prepare ready made accounts for users for existing, prepare brand new accounts and accounts with transactions already")**
   - **Action in plan (Phase 3 verification):** Prepare a non-destructive defense seed/verification checklist with three distinct test account tiers: (a) brand-new roster student ready for activation, (b) active student/faculty with clean standing, and (c) active student/faculty with existing loans, reservations, overdue fines, and payment receipts.
3. **Library funds flow ("Ask Ma'am Juday where is the money collected from the library goes to?")**
   - **Action in plan:** Confirm with Ma'am Juday the official STI College Ormoc accounting/cashier remittance destination so the labels on [LibraryFundsPage.tsx](apps/web/src/features/payments/LibraryFundsPage.tsx) and [LibraryFundsSummary.tsx](apps/web/src/features/payments/LibraryFundsSummary.tsx) reflect the exact campus office/account where counter cash and online collections are remitted.

---

## How — 3-Phase Breakdown

### Phase 1: UI/UX Cleanups, Bug Fixes, Table Layouts & Form Reordering (No Schema Migrations)

**Goal:** Ship all immediate bug fixes, label/layout adjustments, table splits, full-payment enforcement, and lost-book archive visibility without altering database tables.

#### 1a. Add Book Catalog Dialog Layout & ISBN Rules (`fix/add-book-form-and-isbn`)
- **Remove asterisk from ISBN input field & block fabricated ISBNs:**
  - In [AddMultipleCopiesModal.tsx](apps/web/src/features/catalog/AddMultipleCopiesModal.tsx#L23-L32) and [AddMultipleCopiesModal.tsx](apps/web/src/features/catalog/AddMultipleCopiesModal.tsx#L602-L612), remove `generateValidIsbn13()`, the `"Generate valid ISBN-13"` button, and the `*` from the `ISBN` label.
  - Keep strict ISBN-10 / ISBN-13 checksum and official prefix validation (`978`/`979` Bookland prefixes or valid 10-digit checksums) in [isbn.ts](apps/web/src/features/catalog/isbn.ts) and [catalog.validation.ts](apps/api/src/modules/catalog/catalog.validation.ts) so users cannot generate or fabricate arbitrary numbers.
- **Put Add Category directly below the Category dropdown:**
  - In [AddMultipleCopiesModal.tsx](apps/web/src/features/catalog/AddMultipleCopiesModal.tsx#L709-L738), place an inline **"+ Add category"** trigger and quick-create drawer/popover (reusing [CreateCategoryModal.tsx](apps/web/src/features/categories/CreateCategoryModal.tsx) logic) immediately underneath the `Category` `<select>` so staff can create and select a new category in one step.
- **Reorder form layout (Auto-populated fields at top, manual/user-selected fields underneath):**
  - Restructure Section 1 of [AddMultipleCopiesModal.tsx](apps/web/src/features/catalog/AddMultipleCopiesModal.tsx#L558-L755) into two clear visual groups:
    1. **Top group (Auto-populated bibliographic fields):** `ISBN`, `Title`, `Author`, `Publisher`, `Publication year`, `Edition`, `Pages`, and `Abstract / Synopsis` (auto-filled from the catalog lookup API).
    2. **Bottom group (Manual & library-selected fields):** `Category` (+ inline `Add category`), `Number of copies`, `Book location (Shelf / Column / Row)`, `Dewey / Call number`, `Cover image`, and `Book register (Fund source, Cost price, Date received, Remarks)`.

#### 1b. Book Catalog View Details & Condensing Physical Copies (`fix/book-details-and-copy-grouping`)
- **Enlarge View Details dialog & remove Digital Copy section:**
  - In [CatalogTitleDetails.tsx](apps/web/src/features/catalog/CatalogTitleDetails.tsx#L9-L28) and [DeskDialog.tsx](apps/web/src/features/dashboard/DeskDialog.tsx#L5-L8), add a `size` prop (`max-w-4xl` / `max-w-5xl`) so the admin View Details dialog displays larger and more comfortably.
  - Remove the digital file upload/download block from [CatalogDetailsPanel.tsx](apps/web/src/features/catalog/CatalogDetailsPanel.tsx#L28-L39) and rename the `'Files & cover'` tab in [CatalogTitleDetails.tsx](apps/web/src/features/catalog/CatalogTitleDetails.tsx#L9) to `'Cover'` (or fold cover preview into Overview/Catalog details) so Digital Copy is no longer shown when viewing book details.
- **Streamline User Book Overview & Complete Catalog Record physical copies list:**
  - In [BookOverview.tsx](apps/web/src/features/catalog/BookOverview.tsx#L283-L344) and [CatalogDetailsPanel.tsx](apps/web/src/features/catalog/CatalogDetailsPanel.tsx#L35), replace the flat unpaginated list of every physical copy with a **condensed availability summary header** (grouped by Shelf & Availability/Condition counts, e.g., *"8 Available · 2 Borrowed on Shelf A-1"*) paired with a **collapsible/expandable details panel and 5-per-page pagination** (plus a quick barcode/accession filter) so titles with 20+ copies remain clean and scannable while preserving full copy-level details on demand.

#### 1c. Borrow & Return Desk Layout & Table Separation (`fix/borrow-return-tables-and-scanner-layout`)
- **Reposition "Upload Image" below "Use Scanner" button:**
  - In [DeskScanInput.tsx](apps/web/src/features/circulation/DeskScanInput.tsx#L24) and [AttendanceScannerModal.tsx](apps/web/src/features/attendance/AttendanceScannerModal.tsx#L381-L406), stack `"Upload code image"` / `"Choose saved image"` vertically **below** the primary `"Scan with camera"` / `"Use scanner"` button with secondary styling so its role as an optional fallback is visually clear.
- **Separate "Overdue Accounts" and "Ready for Counter Handover" into two distinct tables:**
  - In [AdminCirculationMonitor.tsx](apps/web/src/features/circulation/AdminCirculationMonitor.tsx#L199-L489), split the unified monitor card into **two dedicated, clearly separated `SectionCard` tables**:
    1. **Ready for Counter Handover & Pending Pickups table** (cart handovers and ready reservations waiting at the counter).
    2. **Overdue Accounts & Active Loans table** (with dedicated `Overdue Accounts` and `Active Borrowed` tabs/views so overdue accounts are never mixed with counter handovers).
- **Inline attendance check-in & quick redirect in Borrow workflow:**
  - In [CirculationDesk.tsx](apps/web/src/features/circulation/CirculationDesk.tsx#L345), enhance the `"Attendance is not recorded yet"` banner when a borrower has not checked in: support both the existing one-click **"Check in here"** button (including when loaded from a Ready Pickup request without a scanned QR payload by using `manualCheckIn` with the borrower's `schoolId`), an **inline QR/ID scanner trigger**, and a direct **"Open Attendance Scanner"** quick-action link.

#### 1d. Clearance Search Fix, Audit Logs Pagination, Labels & Full Payment Only (`fix/clearance-audit-labels-full-payment`)
- **Fix Clearance Management search box:**
  - In [AdminClearancePage.tsx](apps/web/src/features/clearance/AdminClearancePage.tsx#L113-L115) and [AdminClearancePage.tsx](apps/web/src/features/clearance/AdminClearancePage.tsx#L402-L420), wire `search` to debounced live filtering (and keep form submit working) across both the **Student clearance** tab and the **Lost-book reports** tab, and ensure `updateUrlFilters` / `RefreshButton` preserve the active search term instead of resetting `load('')`.
- **Audit Logs — display 10 results per page with pagination:**
  - In [AdminAuditLogsPage.tsx](apps/web/src/features/reports/AdminAuditLogsPage.tsx#L280-L284) and [ present pagination footer](apps/web/src/features/reports/AdminAuditLogsPage.tsx#L518-L541), change `pageSize` from `25` to **`10`** (with a page-size selector starting at `10` minimum: `10`, `25`, `50`) and always render the pagination bar so staff can navigate pages cleanly.
- **Library setup — change label `'Courses'` to `'Departments'`:**
  - In [CatalogMaintenancePage.tsx](apps/web/src/features/catalog/CatalogMaintenancePage.tsx#L41-L51) and [CatalogDetailsPanel.tsx](apps/web/src/features/catalog/CatalogDetailsPanel.tsx#L32), update user-facing labels from `'Programs & courses'` / `'Courses'` to **`'Programs & departments'`** / **`'Departments'`**.
- **Remove partial payment, keep only full payment:**
  - In [AdminFinesPage.tsx](apps/web/src/features/fines/AdminFinesPage.tsx#L74) and [AdminFinesPage.tsx](apps/web/src/features/fines/AdminFinesPage.tsx#L268-L293), remove the `'Reduction'` (partial payment) option from the adjustment modal and make the cash payment dialog lock the payment amount to the **exact full remaining balance** (`paying.balance`).
  - In [fines.service.ts](apps/api/src/modules/fines/fines.service.ts#L381-L383), enforce `Math.abs(allocation.amount - remaining) <= 0.001` for fine cash payments (matching the existing full-payment rule on lost-book charges at line 396) so partial payments are rejected server-side while preserving full `Waiver` and `Void` audit adjustments.

#### 1e. Lost Books Archiving & Library Funds Cash Balance (`fix/lost-books-archive-and-funds-balance`)
- **Move confirmed reported lost books to the Archived tables:**
  - In [clearance.service.ts](apps/api/src/modules/clearance/clearance.service.ts#L465-L467), when `decideLost` confirms a lost-book report (with resolution `'Book Price'` or `'Quoted'`), also set `lifecycle_status = 'Archived'`, `availability_status = 'Archived'`, `archived_at = NOW()`, `archive_reason = 'Confirmed lost book report #' || reportId` on `physical_copies`, and insert an `'Archived'` row into `inventory_audit_events`. (If the borrower later brings a replacement copy under `'Awaiting Replacement'`, `replaceLostCopy` restores `lifecycle_status = 'Active'`).
  - Verify [book-archive.ts](apps/api/src/modules/catalog/book-archive.ts#L41-L57) lists these archived lost copies immediately under `/librarian/book-archive`.
- **Library Funds balance reflects all cash transactions handled:**
  - In [practice-funds.ts](apps/api/src/modules/payments/practice-funds.ts#L27-L41) and [practice-funds.ts](apps/api/src/modules/payments/practice-funds.ts#L54-L75), verify `readCashCollections` includes all counter cash receipts (Fines, Lost Book replacement cash payments, Printing cash payments, and Service Charges cash payments) and update [LibraryFundsSummary.tsx](apps/web/src/features/payments/LibraryFundsSummary.tsx#L34-L70) so the primary **Total Library Funds / Balance** headline card reflects the combined total of all cash transactions handled plus net online collections (with a clear breakdown of Counter Cash vs. Online Wallet balance).

#### 1f. Descriptive Hover Tooltips Across Forms (`feat/form-hover-tooltips`)
- Add an accessible `FieldTooltip` / `infoTip` prop to shared form labels and inputs ([components/ui.tsx](apps/web/src/components/ui.tsx)) that renders a compact help icon and descriptive hover/focus tooltip (`role="tooltip"`) on form fields and labels across Add Book, Import Books, Borrowing & Fine Policies, Event Scheduling, Clearance, and Enrollment forms.

---

### Phase 2: Catalog API Auto-Populate, Specific Import Validation, Post-Save Copy Inventory & Interactive Cart / Quick Actions

**Goal:** Deliver deep catalog & circulation workflow upgrades, including multi-field API auto-lookup with abstract, specific row/column import validation, post-save incremental/bulk copy inventory management, interactive Book Cart drawer, and global quick-action search shortcuts.

#### 2a. Multi-Field API Auto-Population & Book Abstract (`feat/catalog-autofill-and-abstract`)
- **Entering a value in any lookup field (ISBN, Title, or Author) auto-populates remaining related fields using the existing API:**
  - Extend [isbn-lookup.service.ts](apps/api/src/modules/catalog/isbn-lookup.service.ts#L8-L20) to parse `description` (from Google Books `volumeInfo.description` and Open Library `description` / `first_sentence`) and `edition` / `pageCount` into `IsbnMetadata` and `TitleCandidate`.
  - In [AddMultipleCopiesModal.tsx](apps/web/src/features/catalog/AddMultipleCopiesModal.tsx#L202-L322), connect debounced lookup triggers not only to `ISBN`, but also to `Title` (and `Author` via `catalogApi.lookupTitles`), displaying a clean one-click candidate picker or auto-filling empty related fields (`ISBN`, `Author`, `Publisher`, `Publication year`, `Category suggestion`, `Abstract / Synopsis`, `Pages`, and `Cover`) when a match is selected or uniquely identified.
- **Display the book's abstract within the book details view:**
  - When a book is saved or viewed in [BookOverview.tsx](apps/web/src/features/catalog/BookOverview.tsx) and [CatalogTitleDetails.tsx](apps/web/src/features/catalog/CatalogTitleDetails.tsx), store the retrieved abstract in `catalog_title_details.synopsis` (or fetch on demand from `isbnLookupService` if `synopsis` is blank and an ISBN exists) and render a dedicated **Abstract** section in the book details view.

#### 2b. Fix Import Books & Specific Missing-Field Validations (`fix/import-books-specific-validation`)
- **Diagnose and fix broken Import Books flow:**
  - Audit and fix [HoldingsImportPage.tsx](apps/web/src/features/catalog/HoldingsImportPage.tsx), [holdings-parser.ts](apps/api/src/modules/catalog/holdings-parser.ts), and [import-automation.service.ts](apps/api/src/modules/catalog/import-automation.service.ts) so `.xlsx` and `.csv` uploads stage, review, and commit reliably without silent stalls or unhandled column mapping mismatches.
- **Specific, actionable validation messages:**
  - Upgrade [holdings-parser.ts](apps/api/src/modules/catalog/holdings-parser.ts) and [HoldingsImportRow.tsx](apps/web/src/features/catalog/HoldingsImportRow.tsx) so every file-level and row-level validation error names the **exact missing or invalid fields** and what is needed (e.g., *"Row 14 (Sheet 1): Missing Author and Category; ISBN '978-123' is incomplete (must be 10 or 13 digits with a valid checksum); Publication Year '2099' cannot be in the future"*).
  - Add a top summary checklist on [HoldingsImportPage.tsx](apps/web/src/features/catalog/HoldingsImportPage.tsx) grouping flagged rows by specific missing requirement (`Missing Title`, `Missing Author`, `Missing Category`, `Invalid ISBN`, `Invalid Copy Count`).

#### 2c. Post-Save Copy Inventory Management (`feat/post-save-copy-inventory`)
- **Incremental & bulk copy management after saving a book:**
  - **API endpoints** in `catalog` / `inventory`:
    - `POST /api/v1/catalog/titles/:titleId/copies` — incrementally add `N` new copies (e.g., adding 1 missing copy when 20 were saved instead of 21) using the contiguous `barcode_sequences` generator (`STIORMOC<year><seq>`, `STI-ACC-<year>-<seq>`) and shelf capacity check, without touching existing copies or circulation history.
    - `PATCH /api/v1/inventory/copies/bulk` — edit shelf location, condition, or register fields for one or multiple selected copies in bulk.
    - `DELETE /api/v1/inventory/copies/bulk` — reduce copy counts or delete/archive selected copies individually or in bulk.
  - **Circulation safety guards:**
    - Lock selected `physical_copies` rows `FOR UPDATE`.
    - Block deletion/reduction of any copy currently in `Borrowed`, `Overdue`, `Pending`, or assigned to an active `Reservation` / `CartHandover` (`422 ACTIVE_CIRCULATION_LOCK`), naming the exact locked accession numbers.
    - If an idle copy has past `borrow_transactions`, `reservations`, or `inventory_audit_events`, preserve active circulation data by **archiving** the copy (`lifecycle_status = 'Archived'`) instead of hard-deleting it; never-used copies entered by mistake (e.g., 21 entered instead of 20) can be cleanly hard-deleted with a `Deleted` audit snapshot.
  - **Web UI:** Enhance the `'Copies & location'` tab in [CatalogTitleDetails.tsx](apps/web/src/features/catalog/CatalogTitleDetails.tsx) and [CatalogDetailsPanel.tsx](apps/web/src/features/catalog/CatalogDetailsPanel.tsx) with **"+ Add copies"**, **"Edit selected / bulk"**, and **"Remove selected copies"** dialogs.

#### 2d. Interactive Slide-Over Book Cart Panel (`feat/interactive-book-cart-drawer`)
- **Display added books immediately in an interactive Book Cart panel:**
  - Create `BookCartDrawer.tsx` (a slide-over drawer and header mini-cart preview connected to `useBookCart` in [book-cart-store.ts](apps/web/src/features/catalog/book-cart-store.ts)).
  - Whenever a Student or Faculty member adds a book from [BookCatalog.tsx](apps/web/src/features/catalog/BookCatalog.tsx) or [BookOverview.tsx](apps/web/src/features/catalog/BookOverview.tsx), automatically open the interactive slide-over Book Cart drawer showing all added books, remaining borrow limit, individual remove checkboxes, **"Submit borrow request"** directly from the drawer, or **"Open full Book Cart"**, eliminating manual navigation to `/student/cart`.

#### 2e. Quick-Action Command Bar & Keyboard Shortcuts (`feat/quick-action-command-bar`)
- **Search box & shortcut keys for main actions:**
  - Build a global `QuickActionCommandModal.tsx` accessible from the top header search/quick-action trigger and keyboard shortcuts (`Ctrl+K` / `Cmd+K` to open palette, plus configurable/documented hotkeys such as `Alt+B` for Borrow Book modal, `Alt+R` for Return Book modal, `Alt+A` for Attendance Scanner, `Alt+N` for Add Book).
  - Typing action keywords (e.g., *"borrow book"*, *"return"*, *"scan attendance"*, *"add book"*, *"issue fine"*) immediately offers and opens the corresponding operational modal or desk drawer without leaving the current page.

---

### Phase 3: System Maintenance Policies, Attendance Purpose & No-Mobile Workaround, Event Lifecycle, Student Promotion & Offline Caching

**Goal:** Implement configurable maintenance rules (per-book copy borrowing limits, grace periods, borrowing/returning time windows, attendance purposes), admin fallback for visitors without mobile devices, strict event scheduling & auto-end enforcement, single-active-semester guard with Option 1 student year-level promotion, and offline transaction caching with auto-sync.

#### 3a. Configurable Per-Book Copy Limit, Grace Period & Borrowing/Returning Time Windows (`feat/circulation-maintenance-limits-and-grace`)
- **Migration `089_circulation_limits_and_grace_period.sql`:**
  - Add `max_borrowable_copies INTEGER NULL CHECK (max_borrowable_copies IS NULL OR max_borrowable_copies >= 1)` to `titles` (and optional default ratio/cap in `borrowing_policy_versions`) so admins can set how many copies of a specific title can be borrowed (e.g., if a book has 10 copies, admin can cap borrowable copies at 7 while keeping 3 for in-library reference, or set per-user/per-title borrow limits without hardcoding).
  - Add `borrow_grace_period_minutes INTEGER NOT NULL DEFAULT 0 CHECK (borrow_grace_period_minutes BETWEEN 0 AND 1440)` and `return_grace_period_minutes INTEGER NOT NULL DEFAULT 0 CHECK (return_grace_period_minutes BETWEEN 0 AND 1440)` to `borrowing_policy_versions` / `fine_policy_versions`.
- **Enforce in API & Web Maintenance:**
  - Update [desk-circulation.policy.ts](apps/api/src/modules/circulation/desk-circulation.policy.ts), [fine-calculator.ts](apps/api/src/modules/fines/fine-calculator.ts), and [circulation-overdue.service.ts](apps/api/src/modules/circulation/circulation-overdue.service.ts) so a loan returned within `return_grace_period_minutes` after `due_at` (and pickup claims within `borrow_grace_period_minutes`) incur zero overdue penalty.
  - Surface **Borrowing & returning allowed time windows** (`borrowOpensAt`/`borrowClosesAt`, `returnOpensAt`/`returnClosesAt` from migration `083`) and **Grace period (minutes)** directly inside **Library setup → Reservations & circulation** ([CatalogMaintenancePage.tsx](apps/web/src/features/catalog/CatalogMaintenancePage.tsx)) as well as [AdminBorrowingPoliciesPage.tsx](apps/web/src/features/borrowing-policies/AdminBorrowingPoliciesPage.tsx), and add the **Borrowable copy limit** field to Add/Edit Book and Catalog Maintenance.

#### 3b. Attendance Purpose Maintenance & No-Mobile Admin Workaround (`feat/attendance-purpose-maintenance-and-workaround`)
- **Migration `090_attendance_purposes_maintenance.sql`:**
  - Create table `attendance_purposes` (`purpose_id`, `name` unique, `counts_seat` boolean, `service_kind` `'General' | 'Borrowing' | 'Printing'`, `is_active` boolean, `sort_order` integer, timestamps) seeded with the 6 baseline purposes (`Library Visit`, `Study`, `Research`, `Book Borrowing`, `Printing`, `Photocopy`) with RLS enabled.
- **Maintenance UI & API:**
  - Add **Library setup → Library purposes** tab in [CatalogMaintenancePage.tsx](apps/web/src/features/catalog/CatalogMaintenancePage.tsx) allowing librarians to add, rename (when unused), toggle seat-counting vs. service-only, or retire attendance purposes without code changes.
- **Workaround when user has no mobile device to select purpose:**
  - In [AttendanceScannerModal.tsx](apps/web/src/features/attendance/AttendanceScannerModal.tsx#L304-L350) and [attendance-confirmation.service.ts](apps/api/src/modules/attendance/attendance-confirmation.service.ts), when a visitor's QR or School ID is scanned and the confirmation is in `'Pending'` state ("Waiting for user to choose a purpose"), add an **"User has no mobile device — Select purpose at desk"** inline control right inside the scanner modal.
  - Staff/Admin can pick the purpose from the active `attendance_purposes` list and click **"Confirm entry on behalf of visitor"** (calling a new staff-authorized `POST /api/v1/attendance/confirmations/:id/staff-confirm` endpoint or direct `attendanceApi.scan`), recording the visit immediately without requiring the student's phone.

#### 3c. Class & Event Scheduling Validation, Early End / Extension & Auto-End Fix (`feat/event-scheduling-controls-and-auto-end`)
- **Enforce date validation on class and event scheduling:**
  - In [attendance-operations.policy.ts](apps/api/src/modules/attendance/attendance-operations.policy.ts#L7-L16) and [LibraryOperationsPanel.tsx](apps/web/src/features/attendance/LibraryOperationsPanel.tsx#L213-L232):
    - Block past start dates/times (`startsAt < now` on creation) and set `min` / `max` on the `datetime-local` pickers.
    - Restrict scheduled event dates to fall within the **active semester period** (resolved from active `enrollment_semesters` / `academic_terms`).
- **Controls to extend an ongoing class/event or end it early:**
  - Add **"End event now"** and **"Extend event (+15m / +30m / custom end time)"** action buttons on active/ongoing events in [LibraryOperationsPanel.tsx](apps/web/src/features/attendance/LibraryOperationsPanel.tsx#L402-L411) backed by `POST /api/v1/attendance/events/:eventId/end-early` and `PATCH /api/v1/attendance/events/:eventId/extend`.
- **Fix: "Scheduled events did not end on the scheduled time":**
  - Currently `library_operational_events.lifecycle_status` stays `'Active'` forever even after `ends_at <= NOW()`, so the UI list in [LibraryOperationsPanel.tsx](apps/web/src/features/attendance/LibraryOperationsPanel.tsx#L389) still badges past events as `Active`.
  - Fix `attendanceOperations.events()` and `libraryState()` in [attendance-operations.service.ts](apps/api/src/modules/attendance/attendance-operations.service.ts#L31) (plus the background job runner) to automatically transition rows with `lifecycle_status = 'Active' AND ends_at <= NOW()` to `'Completed'` (or compute `Completed` dynamically when `ends_at <= clock_timestamp()`) and immediately restore regular library seat capacity and service permissions at the exact `ends_at` timestamp.

#### 3d. Semester Activation Guard & Student Import Option 1: Automatic Promotion (`feat/semester-guard-and-student-promotion`)
- *(Note: Student Import Second Option is explicitly excluded per Ethan's instruction.)*
- **Adding more semesters is allowed, but only one can be activated/enabled at a time:**
  - Verify and harden [enrollment.service.ts](apps/api/src/modules/enrollment/enrollment.service.ts) and `academic_terms` so administrators can create multiple `Draft` / upcoming semesters in advance, while database partial unique index `idx_enrollment_semesters_single_active` and API validation strictly enforce that **at most one semester is `Active`** at any time.
- **Student Import First Option — Automatic Year-Level Promotion (`091_student_promotion_rules.sql`):**
  - When importing a student roster for a new academic year/semester (or running the promotion assistant in [EnrollmentPage.tsx](apps/web/src/features/users/EnrollmentPage.tsx)), automatically detect returning students from the previous semester and compute/validate their promoted year level (`Grade 11 → Grade 12`, `1st Year → 2nd Year → 3rd Year → 4th Year`, flagging graduating `Grade 12` / `4th Year` students for review).
  - If an uploaded roster omits or leaves the old year level on a returning student in a new academic year, offer an automatic promotion preview and update `student_profiles.year_level` and `enrollment_roster_students.year_level` upon librarian confirmation.

#### 3e. Offline Caching for Essential Transactions (`feat/offline-circulation-caching`)
- **Offline queue & automatic background synchronization:**
  - Create an IndexedDB / encrypted local storage transaction queue (`apps/web/src/features/circulation/offline-circulation-queue.ts`) with a persistent connectivity banner in [CirculationDesk.tsx](apps/web/src/features/circulation/CirculationDesk.tsx).
  - **Pre-cache essential lookup snapshot:** While online, periodically cache active borrower directory metadata (School ID, name, role, eligibility status) and active physical copy barcodes/titles in IndexedDB so staff can scan a borrower and book barcode during an internet outage.
  - **Queue when offline:** When `navigator.onLine === false` or the checkout API fails with a network timeout, save the scanned borrower payload/School ID, copy barcode, desk mode (`TakeHome` / `InLibrary`), timestamp, and an idempotent `requestId` (`UUID`) into the local offline queue and show a clear **"Saved to offline queue (Pending sync)"** receipt.
  - **Auto-sync on reconnect:** Listen for the `online` event and periodic heartbeat; automatically replay queued transactions in chronological order against `/api/v1/circulation/desk/checkout` using their original idempotent `requestId` (preventing duplicates via `circulation_scan_receipts`), and surface a summary notification of synced vs. conflict items for staff review.

---

## Summary of Complete Requirement Coverage

| Sir Gerzon Revision Item | Assigned Phase & Slice |
| --- | --- |
| Concurrency check across multiple simultaneous users | Architectural baseline + tested in all 3 phases |
| Prepare ready-made test accounts (existing, brand-new, with transactions) | Phase 3 verification & defense prep |
| Confirm with Ma'am Juday where collected library money goes | Pre-implementation / Phase 1e label alignment |
| Remove asterisk from ISBN input field | **Phase 1a** |
| Do not allow users to manually generate or fabricate ISBNs | **Phase 1a** |
| Put Add Category below Category dropdown in Add Book dialog | **Phase 1a** |
| Structure Add Book form: auto-populated fields at top, manual below | **Phase 1a** |
| Improve View Details dialog, make display bigger | **Phase 1b** |
| Remove Digital Copy in the form when viewing details | **Phase 1b** |
| Streamline User Book Overview & Complete Catalog Record physical copies list | **Phase 1b** |
| Reposition "Upload Image" below "Use Scanner" button | **Phase 1c** |
| Separate "Overdue Accounts" and "Ready for Counter Handover" into 2 tables | **Phase 1c** |
| Integrate inline attendance scanner / quick-action check-in in borrow flow | **Phase 1c** |
| Fix search box in Clearance Management | **Phase 1d** |
| Audit Logs: display 10 minimum results, add pagination | **Phase 1d** |
| Library setup: change label `'Courses'` to `'Departments'` | **Phase 1d** |
| Remove partial payment, keep only full payment | **Phase 1d** |
| Move reported lost books to Archived tables | **Phase 1e** |
| Library Funds: balance reflects all cash transactions handled | **Phase 1e** |
| Implement descriptive hover tooltips on form fields and labels | **Phase 1f** |
| Entering a value in any field (e.g. Title) auto-populates related fields via API | **Phase 2a** |
| Display book's abstract within book details view from existing API | **Phase 2a** |
| Fix broken Import Books function | **Phase 2b** |
| Specific validation for importing books (inform what is missing/needed) | **Phase 2b** |
| Post-save copy inventory management (incremental add, single/bulk edit & delete, circulation guard) | **Phase 2c** |
| Interactive Book Cart slide-over panel immediately on adding a book | **Phase 2d** |
| Quick action search & shortcut keys for main actions (e.g. borrow book modal) | **Phase 2e** |
| Maintenance for borrowing book copies limit (don't hardcode limit per book) | **Phase 3a** |
| Configurable grace period for book borrowing and returns in maintenance | **Phase 3a** |
| Maintenance to set time allowed for borrowing and returning books | **Phase 3a** |
| Add maintenance for library purpose | **Phase 3b** |
| Add workaround if user has no mobile device to select library purpose (admin chooses) | **Phase 3b** |
| Enforce date validation on class/event scheduling + extend or end early | **Phase 3c** |
| Fix scheduled events not ending on the scheduled time | **Phase 3c** |
| Adding more semesters allowed, but only one activated/enabled at a time | **Phase 3d** |
| Import students First Option: automatic promotion to next year level | **Phase 3d** |
| Import students Second Option: end-of-semester auto-deactivation & cross-reference | **Excluded per Ethan's request** |
| Offline caching for essential transactions with auto-sync on reconnect | **Phase 3e** |

---

## Implementation Tracking

- [x] **Phase 1:** UI/UX Cleanups, Bug Fixes, Table Layouts & Form Reordering (`1a`–`1f`) — implemented on `feat/sir-gerzon-revisions-phase-1` (no schema migrations)
- [x] **Phase 2:** Catalog API Auto-Populate, Specific Import Validation, Post-Save Copy Inventory & Interactive Cart / Quick Actions (`2a`–`2e`) — implemented on `feat/sir-gerzon-revisions-phase-2` (no schema migrations)
- [x] **Phase 3:** System Maintenance Policies, Attendance Purpose & No-Mobile Workaround, Event Lifecycle, Student Promotion & Offline Caching (`3a`–`3e`, migrations `089`–`091` drafted — pending Ethan's approval to apply live) — implemented on `feat/sir-gerzon-revisions-phase-3`

---

## Change Log

| Date | Change |
| --- | --- |
| 2026-11-28 | Created 3-phase implementation plan for Sir Gerzon's 3-page revision list (excluding Student Import Second Option as instructed). Status set to `planned` awaiting Ethan's review. |
| 2026-11-28 | Implemented Phase 1 (`1a`–`1f`) on branch `feat/sir-gerzon-revisions-phase-1`: ISBN optional & generator removed, inline Add Category, auto-populated fields top / manual below, bigger View Details without Digital Copy, condensed paginated copies, Borrow & Return separated tables + Upload Image below scanner + inline attendance scanner, live Clearance search, 10-row paginated Audit Logs, Departments label, full-payment-only fines, lost-book archiving, total Library Funds balance card, and form hover tooltips. Status `inprogress`. |
| 2026-11-28 | Implemented Phase 2 (`2a`–`2e`) on branch `feat/sir-gerzon-revisions-phase-2`: multi-field Title/Author/ISBN API auto-populate + Abstract storage & BookOverview display, specific missing/invalid field validation & grouped summary in Import Books, post-save incremental add / bulk edit / circulation-safe bulk remove for physical copies, interactive slide-over BookCartDrawer, and global Ctrl+K QuickActionCommandModal with role-aware shortcuts and inline Circulation Desk & Attendance Scanner modals. Status `inprogress`. |
| 2026-11-28 | Implemented Phase 3 (`3a`–`3e`) on branch `feat/sir-gerzon-revisions-phase-3`: drafted migrations `089`–`091` (not yet applied to live DB), added configurable borrow/return grace periods and per-book borrowable copy limits, added attendance purposes maintenance & no-mobile desk confirmation workaround, fixed scheduled event auto-completion + added past-date/semester validation + early end & +30m extend controls, hardened single-active-semester index & Option 1 automatic student year-level promotion (Option 2 excluded), and added offline circulation queue + auto-sync banner in CirculationDesk. |
