# Database Schema Context

## Account terms acknowledgment — 2026-12-11

Additive migration `097_account_terms_acknowledgment.sql` is written and pending live approval. `account_terms_versions` stores approved immutable content, version, and digest. `account_terms_policy` defaults to disabled and captures the existing-account cutoff on first enablement. `account_terms_acknowledgments` stores immutable, versioned receipts with server timestamps. The migration records no acceptance for existing accounts and seeds no official terms. Once enabled, new Student and Faculty accounts must acknowledge the approved version. Authenticated security and recovery routes remain available. See [the accounts contract](defense-revisions/accounts-contract.md).

## Finalized return fine breakdown — 2026-12-11

Additive Postgres migration `098_return_fine_breakdown.sql` adds nullable JSONB `borrow_transactions.return_fine_breakdown`. New returns store the final calculation and the recorded return timestamp in the same transaction as the loan, fine, inventory, and audit updates. The snapshot records the due and return instants, the fine policy version and rates, the per-date charge, the cap, and the final amount. Old records have no snapshot. Reading their history leaves the original financial amounts and payment history intact. Migration `098` is pending release and approval.

## Shared violation warning rules — 2026-11-25

Additive Postgres migration `087_shared_violation_warning_rules.sql` (written on `feat/shared-violation-warning-rules`, pending live apply; next unused **088**) adds `warnings_before_fine` and `level_warnings` (`jsonb`) to `violation_settings` and `allowed_levels` (`text[]`) to `violation_categories`. Violation progression counts non-voided `conduct_incidents` (plus legacy `conduct_students.prior_warnings`) across all categories for a person, using the library-wide default or per-level override (`Grade 11`, `Grade 12`, `1st Year`, `2nd Year`, `3rd Year`, `4th Year`). Historical incidents and issued fines remain unchanged. See [plan](plans/2026-11-25-shared-violation-warning-rules.md).

## Hosted-system integration — 2026-11-20

Application source matches hosted deployment `dpl_8SSF1zDLKLbi4y6tHoKBB4nkSVe5` for Student, Faculty, Staff, Librarian and Admin. Existing main migration bytes are preserved. Latest applied migration **076** (`074_violation_categories.sql`, `075_violation_fine_four_digits.sql` and `076_violation_fine_limit_setting.sql`, all applied 2026-11-20 with Ethan's go-ahead); `077_enrollment_roster_source_kind.sql` written on branch `fix/system-audit-remediation` (not yet applied to live Supabase); `078_app_role_manila_timezone.sql` (revisions phase 1) and `079_copy_conditions.sql`, `080_unassigned_copy_shelf.sql`, `081_shelf_ddc_range.sql`, `082_lost_book_replacement.sql` (revisions phase 2) written on their feature branches (none applied yet), next unused **083**; no migration is run by merging. See `docs/plans/2026-11-20-hosted-system-main-merge.md` and `docs/plans/2026-11-20-full-system-audit-fixes.md` for checks and source boundaries. Older deployment/tracker notes below are historical.

## November 18 application rollback

The fines-and-borrowing-policies application merge d3e5fe3 is reverted at the owner's request. The borrowing-policy editor is archived again and the previous fine calculator is restored. Already-applied migrations 038 and 040 and their additive schema/data remain intact. Latest applied 040 / next unused 041 remains valid. No database rollback was executed. See [rollback record](plans/2026-11-18-undo-fines-merge.md).

## Fines and borrowing policies integration — November 18, 2026

Read-only checks confirm applied migrations `038_fine_policy_maintenance.sql` and
`040_library_hours_8am_5pm.sql` with exact source checksum matches. The fine-policy
change reason and three CHECK constraints exist; RLS is enabled and browser roles
have no table access. Open days run 08:00–17:00; Sunday remains closed. Latest
applied migration is **040**, **039** remains reserved, next unused is **041**.
No database writes or migration replays occurred during this integration.

Historical integration behavior (reverted on 2026-11-18): Borrowing policies and Fine rules were available only to the Librarian. New fine
rules retain history and apply according to each loan's due instant. Due-date
hourly charging stops at closing and is bounded by the daily rate; later closed
days retain the accrued due-date amount. See [integration evidence](plans/2026-11-18-fines-branch-integration.md).

## Maintenance schema integrated on November 18, 2026

Applied additive Postgres **030_october17_maintenance.sql** on October 22.
This historical record does not supersede the current migration tracker. Dewey remains deferred. Before/after count/hash snapshots of 12 existing operational tables
matched exactly; seven new ledgers were empty after migration.

Historical previews resolve optional Student/Faculty IDs before review and duplicate checks. Exact duplicates sort before the bounded similar-entry warning list, including older entries; linked user IDs remain recognized after name changes. This is service logic and adds no schema migration.

`historical_print_entries` retains actual service/payment instants separately from
entry actor/time. Only supported confirmed payments enter revenue, on receipt date.
Unknown counts/identities remain unrecorded; corrections/voids retain append-only
`library_maintenance_events`. No online queue, stock, receipt or email is fabricated.
`print_supply_details` describes existing paper/ink without changing stock units or
quantities. `maintained_item_categories`, `maintained_stock_items` and append-only
`maintained_stock_movements` separate printing materials from merchandise by kind,
including a composite category foreign key. Monetary values use exact decimals;
stock units, nonnegative balances, version checks, row locks and actor/key-scoped
`library_maintenance_commands` protect concurrent/retried changes. Merchandise
changes do not produce sales revenue or affect library copies.

Four security-invoker server report views combine source-labelled service,
confirmed revenue, recorded restock facts and current supply descriptions. All new
tables enable RLS; tables, sequences and views revoke direct browser-role access.
Only existing Librarian authority can access the new APIs. The migration runner
uses the explicit public ledger and transaction-local search path; disposable
acceptance schemas likewise use transaction-local paths and exact-name cleanup.
See [implementation and remaining human acceptance](revision-oct17-remaining-implementation.md).


## Engine note (updated 2026-11-11)

The API runs on Supabase PostgreSQL only (`DATABASE_URL`, `pg`). MySQL was retired on 2026-11-10; see [mysql-removal-plan.md](mysql-removal-plan.md). History of the move: [supabase-migration-plan.md](supabase-migration-plan.md).

- When `DATABASE_URL` (postgresql://…) is set, the runtime uses `pg` against drafts under [database/supabase/](../database/supabase/).
- The current migration tracker is maintained in `.cursor/agent-protocol.md`: latest applied 040, next unused 041, with 039 reserved. Earlier engine notes below are historical.
- Additive MAIN product tables for Postgres land in `database/supabase/005_main_product_gapfill.sql` (033–040).
- Applied Supabase Phase 2 files `012`–`014` add `book_quotations`, lost-report charge resolution, `library_job_runs`, `invoice_setup`, and `customer_invoices`. Since 2026-11-11 the scheduled jobs use `scheduled_job_state` and `scheduled_job_runs` from `019` (one row per job, created on first claim; leases, cursor, 30-day history); `library_job_runs` is no longer read or written. Existing payment rows now have `document_label='Legacy Receipt'`; future rows default to `Payment Record`.
- Branding 033 changes the default public library name and updates the former stock name. It preserves customized names.
- Invoice setup and ledger tables are retained but the invoice module is archived as of 2026-09-28. They remain in the schema health check because Admin account history and fine-payment reversal can refer to existing invoice records. The active app does not expose invoice pages or operations. Printing and fine payment records remain active and retain their original labels.
- Applied Supabase Phase 6 file `015` adds `registration_requests` with hashed one-time codes and password hashes pending approval, the Library Staff role, a private `profile-avatars` Storage bucket, and `profile_avatar_submissions`. Current local registration puts every public role in `PendingApproval` after email verification; Admin review creates an Active account or marks the request Rejected. The API supplies standard decision notes and records the reviewer/time without a typed Audit reason. Completed/rejected requests clear their extra password hash. Applied Supabase file `016` backfills missing `accounts` links for existing Student/Faculty `users`, retaining their school ID, password hash, role, status, and operational user ID. The MySQL rollback reference `047` also extends account/user role enums with Staff but remains unapplied.
- The 2026-09-25 historical data cutover copied local MySQL rows into Supabase after applying Postgres 008–009. Hosted users/accounts were preserved, and the pre-cutover hosted snapshot is in schema `mysql_cutover_backup_20260925100301`. Postgres 010 adds book archive actor and floor image version metadata. Postgres 011 adds account authentication versions and management audit events. Product files 012–016 are now applied; the private pre-migration snapshot of affected rows for 012–015 is `migration_backup_20260927154637`. The current tracker above supersedes historical numbering. See the cutover record in the migration plan.

## Borrowing policy management archive — 2026-10-17

The owner temporarily archived the Borrowing policies editor. Navigation is removed, its protected page shows an archived notice, and the authorized management API returns HTTP 410. Saved policy versions/material rules and the direct circulation policy resolver remain active and unchanged. No schema or data changes. See [archive and restoration instructions](borrowing-policies-archive-20261017.md).

## Book import formatting cleanup — 2026-10-17

The importer retains original cells in `catalog_import_rows.source_json`. Optional `data_json.autoCorrections` records field/before/after/reason for safe formatting changes; optional `categoryName` and `shelfLocation` retain names from mapped file columns. Existing batches without these keys remain valid. Reviews preserve server-stored correction history instead of accepting client-supplied history. Categories now explicitly return Active status and version 1 in catalog options, reflecting their existing lack of an archive lifecycle. No table, column, migration or existing record changes are required. See [behavior and verification](book-import-auto-cleanup-20261017.md).

## Target requirements versus current baseline

### Cart handovers and unavailable-book reservations — 2026-10-16

Applied additive Postgres `027_cart_handover_reservation_split.sql` adds `reservations.request_kind`, constrained to `Reservation` or `CartHandover`. This ledger stores copy holds; neither kind creates a loan before physical handover. Existing rows default to Reservation and retain every original field. No attempt is made to guess their historical intent.

New available-book cart submissions atomically assign available copies after existing waiting reservations have been served. CartHandover rows are `approved` (displayed as Awaiting handover), require an assigned copy, and cannot have a reservation deadline or ready timestamp. They appear in Borrow & return, not Book queue. Staff start checkout from the stored identity/copy and confirm handover. A stale cart is rejected in full; it is never silently converted into reservations.

New Reserve book actions only accept titles with no available copy. These Reservation rows retain ordered Waiting, Preparing, Ready, Collected/Cancelled/Expired progression. Mark ready starts the fixed 24-hour deadline. Public and signed-in catalog actions, borrower My books, dashboard counts and request reports distinguish the flows. Reservation limits apply to reservations; the existing combined borrowing commitment limit still covers loans and both hold kinds.

Migration tracker: applied Postgres 027, next 028. MySQL reference 048, next 049 unchanged. The active revised flow requires Postgres. See [implementation and verification](cart-handover-reservation-split-20261016.md).

### Owner circulation amendment — 2026-10-16

Completed cart cleanup now reads the authenticated borrower's active loan/request title IDs from `/api/v1/borrow/cart-state` and removes only matching local cart selections on opening, focus and periodic refresh. No database records are removed or statuses changed. See [cleanup verification](cart-completed-item-cleanup-20261016.md).

Earlier repair before migration 027: no DDL was required; its tracker was Postgres 026/next 027 and MySQL reference 048/next 049. The later request-kind amendment above supersedes its all-cart-requests-enter-queue behavior. The permanent attendance credential is the sole QR generated by active user routes and remains stable across sign-ins/services; staff choose purpose. Old signed purpose codes remain readable for compatibility. Catalog actions add locally to the cart; submitting creates queue/preparation records and copy holds, not new Pending borrow transactions. Ready request checkout derives the borrower and exact copy from stored records without returning the QR secret. Explicit handover creates/promotes one Borrowed transaction and links/collects its request atomically. Existing Pending history remains compatible. Staff permissions, account/attendance/operating-policy/deadline/copy/limit guards and idempotent receipts remain enforced. See [four-fix work record](qr-cart-queue-checkout-20261016.md) for verification and limits. This supersedes earlier purpose-QR generation and Pending-request descriptions below.

### Revision Phase 8 addition — 2026-10-12

No DDL or new cache tables. Postgres product migration 026 remains latest / next 027, MySQL rollback reference 048 / next 049 unchanged. Role dashboards derive live task, attendance, approval, clearance and collection counts in a read-only snapshot. Staff queries exclude account/collection administration. Student/Faculty dashboard standing calls the authoritative clearance computation with cache updates disabled; missing linked profiles are unverified, never presumed cleared.

Librarian-only `/api/v1/admin/reports` and its export route read 13 existing source ledgers with shared literal search/status and date/term filters, bounded to 20,000 matching rows. Historical ranges use the documented transaction timestamp; holdings/supplies/clearance describe current snapshots. Timestamp-with-zone values convert explicitly to Asia/Manila; legacy local timestamp columns retain their existing meanings. Report reads do not change loan, request, attendance, payment or clearance records. Current-account guards and ownership contracts remain enforced. See [Phase 8 work record](revision-phase8-local-implementation.md); human usability acceptance remains pending.

### Revision Phase 7 addition — 2026-10-12

Applied additive Postgres `026_revision_phase7_collection_review.sql`; latest product file **026**, next unused **027**. Private snapshot `revision_phase7_backup_20261012` verifies unchanged accounts, books/metadata, copies, loans and requests. `collection_reference_versions` and singleton `collection_review_settings` record the owner-approved starting year 2026 for 2026–2027. `collection_age_status` is a derived cache; reports calculate live classifications. `collection_review_decisions` and `collection_requirement_versions` are append-only, actor/evidence-linked history. Approved requirements snapshot eligible digital file IDs; new uploads need a new reviewed version. `collection_requirement_status` and `collection_review_alerts` support deduplicated notices. All seven tables use server-only RLS and client-role revocation. Review/Retain/Replace/Recommend archive never changes copy or circulation states. CHED criteria are not active until school evidence and course mappings are verified. See [work record](revision-phase7-local-implementation.md).

### Revision Phase 6 addition — 2026-10-11

Applied additive Postgres `025_revision_phase6_book_requests.sql`; latest product file **025**, next unused **026**, MySQL reference **048** / next **049** unchanged. A private snapshot in `revision_phase6_backup_20261011` retains accounts, users, copies, materials, reservations and borrow transactions. Existing Pending cart transactions gain request links while retaining their transaction IDs. Existing request history is retained and does not generate historical email.

`reservations` remains the request ledger: `pending` means Waiting, assigned `approved` means Preparing, `ready_for_pickup` starts exactly 24 elapsed hours at staff readiness, and `claimed` means Collected. Added client request keys, preparation and readiness instants; existing Manila pickup timestamps retain their meaning. `book_request_events` holds deduplicated status history. `book_request_email_deliveries` is a durable provider delivery queue with leases, bounded retries and visible failure states. New tables have RLS enabled and browser-role grants revoked. SMTP sends happen after commit; a crash after provider acceptance can cause repeat delivery on recovery, but cannot duplicate a committed request or loan.

Physical copies are allocated under the same settings-row lock as Phase 5 desk operations. Held copies reduce availability; another eligible available copy of the same title remains visible. Cancel/expiry/returns advance the next eligible waiting borrower into preparation without automatic readiness. QR lookup lists held requests; matching-copy selection, current attendance, account status, policy and deadline are checked again before one authoritative checkout. Enrollment validation remains the owner's temporary Active-account rule pending Revision Phase 2.

### Revision Phase 5 addition — 2026-10-11

Applied additive Postgres `023_revision_phase5_desk_circulation.sql` and `024_revision_phase5_reading_materials.sql`; latest product file **024**, next unused **025**, MySQL **047** unapplied / next **048** unchanged. `in_library_uses` references exactly one physical book-copy/material pair or native `research_inventory` row, the user and current visit. Partial unique indexes prevent two open assignments for a copy. `circulation_scan_receipts` binds a request ID to the operator, operation, intent digest and committed result. Both tables are server-only with RLS and revoked browser-role grants.

Take-home lending retains `borrow_transactions` and its approved policy snapshot. In-library use requires a seat-counted visit, is due at the same-day configured closing cutoff, consumes no home-loan slot, and creates no automatic home-loan fine. Attendance checkout does not end the assignment; the job runner flags missing handbacks for staff review. Actual scanned handback ends it. Returned waiting copies enter preparation with no pickup deadline; existing staff Mark Ready starts pickup timing. Enrollment remains **Enrollment not verified** until Revision Phase 2 is built. See [work record](revision-phase5-local-implementation.md).

### Revision Phase 4 addition — 2026-10-11

Applied additive `022_revision_phase4_attendance.sql` after owner choices **1A, 2A, 3A**. Existing visits, credentials and loans remain authoritative. Server-only RLS tables are `attendance_operation_settings`, `library_operational_events` and `attendance_scan_receipts`. Nullable `attendance_logs.seat_visit` retains each new entry's classification; legacy visits use the approved purpose mapping. Nullable `checkout_source` identifies Scan or Automatic closing exits.

Only Printing is excluded from occupied seats. Event capacity is the seats remaining for regular visitors in the affected space; overlapping events apply the minimum remaining library capacity and intersect service permissions. Open operating days retain their opening times and close at 7 PM; approved entry/automatic checkout cutoff is five minutes earlier, 6:55 PM. Attendance recovery writes the intended local cutoff, preserves history, and never returns loans. New scan/capacity/event changes serialize on the library profile row; scan receipts deduplicate stable request IDs and the credential cooldown is 30 seconds. Purpose QR is signed and expires after 15 minutes while retained permanent passes remain supported.

Attendance SQL explicitly uses Asia/Manila instead of the pooler's default UTC; visit durations use full timestamps. Durable job timestamp values use explicit UTC on the existing timestamp columns and API status converts them to instants; this keeps five-minute leases and minute deduplication consistent across runtime timezones. Latest applied product file 022, next unused 023; MySQL reference remains 047/next 048 and the new extension targets the active Postgres driver. See [Phase 4 work record](revision-phase4-local-implementation.md).

### Revision Phase 3 addition — 2026-10-11

Applied additive Postgres `021_revision_phase3_catalog.sql`. Existing title/copy/material/research identities remain authoritative; no baseline tables were replaced. New server-only RLS tables are `catalog_resource_types`, `catalog_locations`, `catalog_programs`, `catalog_courses`, `catalog_title_details`, `catalog_title_programs`, `catalog_title_courses`, `catalog_digital_files`, `catalog_import_batches`, and `catalog_import_rows`.

Title details hold an explicit copyright year separately from `titles.publication_year`, edition/pages/descriptions and versioned metadata. Programs/courses attach through joins. Foundation archival retains historical links; only active entries may be assigned to new imports. Copy shelf selection reads managed catalog locations while preserving existing category/grid information.

Imports persist source provenance, mappings, overlap decisions, optimistic row versions and per-row results. Catalog writes require a reviewed Ready row and run in transactions with shared identity locks. Repeated commits retain Imported results and do not recreate copies; reusing an earlier overlapping row attaches its title/program links without adding copies. Newly imported physical copies retain the `physical_copies.material_id` bridge and asset identifiers required by existing circulation.

Digital bytes use the private `catalog-digital-files` Storage bucket (PDF, maximum 4 MB). Public download is through the server only, after active-title/file and recorded distribution-permission checks. Public DTOs omit storage paths, rights notes, account IDs, QR secrets and borrower history. `/api/public/catalog` is anonymous read-only; `/api/v1/admin/maintenance` requires the main Librarian's `library.manage` authority. See [local acceptance record](revision-phase3-local-implementation.md). Next Postgres number **022**; MySQL remains a historical reference, inactive locally.

The target product requirements are the preserved PDFs indexed by [source-of-truth.md](source-of-truth.md). This file documents the **currently implemented** database baseline; it must not override newer product requirements.

Known target gaps include Library Staff/Student Assistant authorization, renewals, expanded reservation states, richer catalog/research data, and the future time-synchronized dynamic QR mode. Permanent offline attendance passes, cash fine collection, fine caps and infractions, operating-calendar calculation, print revenue/supply history, and archive/clearance audit trails now have additive schema support. Add remaining gaps through versioned, backward-safe migrations before depending on them in application code.

The structural catalog migration `20260816_002_book_research_management.sql` (retired MySQL migration (removed 2026-11-10; restore with `git show a767d88:database/migrations/<file>`); its tables are in `database/supabase/001_from_baseline.sql`) supplies the active four-table `titles`, `authors`, `research_records`, and `physical_copies` model used by the API. `physical_copies.material_id` is the explicit compatibility mapping to the existing `materials.material_id` value. Deployments with legacy material rows still require a separately reconciled data backfill.

## Canonical executable schema

The authoritative schema is the ordered set of files in [database/supabase/](../database/supabase/) (Postgres): explicit primary and foreign keys, named indexes and constraints, and triggers for rules `CHECK` constraints cannot express.

When this context and the applied SQL differ about what is currently executable, the applied SQL is authoritative. When the SQL script differs from the preserved product PDFs, the PDFs define the target and the difference is migration work.

## Modeling decision

Each row in `materials` represents one individually barcoded physical library item. If the library owns three copies of the same title, the database stores three material rows with different barcodes. This matches the capstone's requested Material ID and Barcode workflow and keeps circulation scanning simple.

If the project later needs MARC-style cataloging or large multi-copy collections, introduce separate title-level and copy-level tables through a planned migration rather than changing the current meaning of `material_id` in place.

## Relationship map

```text
roles --< users
           |--< borrow_transactions >-- materials >-- categories
           |          |
           |          +-- fines --< fine_adjustments
           |                       |-- fine_infractions
           |                       +--< fine_payment_allocations >-- fine_payment_receipts
           |
           |--< reservations >---------- materials
           |--< attendance_logs
           |--< print_requests
           |-- clearance_statuses
           |--< notifications
           +--< paper_replenishments >-- bond_paper_stocks

printers --< ink_repository
```

## Table ownership

### Identity and access

Logout revocation (2026-10-16): both logout routes use existing `accounts.auth_version` / `users.auth_version` guards to invalidate the authenticated version immediately. Account and user versions may differ; bearer logout compares the account version, while cookie logout compares the user version. Revocation locks account then user, increments both and removes related cookie sessions in one transaction only if the presented version is still current. A delayed older logout preserves a newer login. Explicit bearer credentials take precedence over a coexisting cookie on logout; CSRF remains required. No schema migration; Postgres 026 / next 027 and MySQL reference 048 / next 049 unchanged. See [repair evidence](revision-phase1-logout-repair-20261016.md).

- `roles`: currently System Administrator, Librarian, Student, and Faculty. The target model also requires restricted Library Staff/Student Assistant access.
- `users`: institutional ID, JWT-compatible `school_id`, profile, normalized `role_id`, JWT-facing `user_role`, hashed password, education data, and activation state. `System Administrator` maps to `Admin` at the JWT boundary.
- `accounts`: normalized credential identity keyed by unique `school_id`, with contact number, bcrypt password hash, explicit JWT-facing role, and Active/Deactivated/Archived lifecycle. A nullable unique `user_id` is the backward-compatible bridge for identities imported from `users`.
- `student_profiles`: one-to-one student academic extension containing first/last name, program or strand, and year/grade level. It never stores credentials or authorization state.
- `auth_sessions`: expiring server-side session payloads keyed by an opaque session ID.

Accounts should be deactivated through `account_status`; do not delete users with operational history.

Phase 2 migration MySQL `042` (rollback reference) / applied Supabase `011` adds `auth_version` to both `accounts` and `users` and `account_management_events` with the affected account, actor, action, old/new status or changed field names, reason, and time. Current local behavior lets each active account owner edit their own name and, for Students, program and year; school email, school ID, and role stay fixed. The old Admin profile-edit route has been removed. Admin can read profile changes in the event history and deactivate/reactivate non-Admin accounts; both identity rows change status in one transaction and increment authentication versions. Every protected JWT request checks current account status and version, and legacy session requests check linked operational user and account state. The User Archive groups Deactivated and historically Archived accounts without deleting their operational history. New manual Archived transitions are disabled.
Expired rows in `auth_sessions` are periodically removed by the API session store.
Migration `20260816_005_jwt_role_authentication.sql` adds the unique `school_id` and indexed four-value `user_role` compatibility fields without replacing normalized roles or server-side sessions.
Migration `20260820_007_normalized_accounts_authentication.sql` adds `accounts` and `student_profiles`, backfills existing user credentials into linked account rows, and leaves all operational `users.user_id` foreign keys unchanged. New mobile-style student registration writes only the normalized account/profile pair; downstream operational enrollment can link an account to a user through `accounts.user_id` when those workflows are introduced.

### Catalog

- `categories`: unique category name, optional description, physical shelf-location tag, and creation/update timestamps. Supabase migration `008` already added the nullable `description` text column; Phase 2 A2 reads and edits it without a new Postgres migration. MySQL reference migration `043` adds the field for rollback compatibility and is not applied locally. The MySQL table uses `utf8mb4_unicode_ci`; category names are case-insensitively unique.
- `materials`: barcode, title, author, ISBN, year, category, shelf, type, and availability.

The `department_or_program` and `abstract_text` fields support thesis/manuscript analytics and discovery.

Category shelf locations are trimmed, non-empty administrator-defined labels up to the existing `VARCHAR(100)` boundary. They are intentionally not restricted to a Shelf/Aisle pattern, so values such as `Cabinet 4-B` and campus-specific free-form locations remain valid. Bulk book entry accepts only category IDs and book locations currently present in Category Management; both selectors are populated from the live category query.

The additive Book and Research/Thesis target model is defined by migration `20260816_002_book_research_management.sql`:

- `titles`: one bibliographic title/edition or research work, linked to `categories`. Migration `037_book_register.sql` adds the register fields `classification`, `volumes` and `remarks`; edition and pages stay in `catalog_title_details`.
- `authors`: ordered, normalized author credits owned by a title.
- `research_records`: one-to-one thesis metadata including adviser, abstract, program, code, and viewing state.
- `physical_copies`: accession, barcode, shelf, condition, availability, scan timestamp, and lifecycle per copy. Migration `037_book_register.sql` adds the register fields `fund_source`, `fund_detail` and `cost_php` (cost per copy, backfilled from `titles.purchase_price`); `acquired_at` is the date received.
- `book_titles`: a read-only compatibility view added by migration `20260823_013_book_catalog_compatibility.sql`. It exposes the requested `id`, `title`, aggregated `author`, `isbn`, `publisher`, `publication_year`, and `category_id` contract while keeping `titles`, `authors`, and `physical_copies` authoritative. Catalog-focused composite indexes are added to the normalized source tables; application writes must never target this view.
- `inventory_audit_events`: append-only barcode verification, condition-change, manual availability-change, and lost-override history, including before/after condition and availability values, the physical copy, verifier, barcode snapshot, and timestamp. Migration `20260820_006_inventory_audit_events.sql` creates the table; migration `20260820_008_inventory_condition_availability_policy.sql` expands the audited event and condition contracts without changing `physical_copies.material_id` compatibility.

`physical_copies.material_id` is the backward-compatibility bridge to legacy circulation. Preserve existing `materials.material_id` values during backfill. Archive lifecycle records that have history; do not hard-delete a borrowed, overdue, or historically circulated copy.

Inventory conditions are `Good`, `Fair`, `For Repair`, `Damaged`, and `Lost`. Good, Fair, For Repair, and Damaged changes preserve the copy's current availability exactly; condition and availability are separate audited actions. A librarian may manually toggle an idle copy between `Available` and `Unavailable`. Active loans or assigned reservations block that manual toggle. `Lost` is the sole automatic exception: a transaction forces both normalized and legacy availability to `Unavailable`, releases unclaimed accession assignments back to the pending queue, and records a `Lost Override`. Database triggers preserve this invariant if application code is bypassed. Changing a Lost copy to another condition does not restore availability automatically. `physical_copies.last_scanned_at` supplies the latest verification display, while `inventory_audit_events` preserves the full audit history.

Migration `20260820_009_research_thesis_inventory.sql` adds the independent physically bound research ledger:

- `research_inventory`: thesis title/authors/adviser/year plus a unique accession, barcode, shelf, condition, availability, last-audit timestamp, and row version. It intentionally has no foreign key to `titles` or `physical_copies`.
- `research_inventory_audit_events`: append-only verification, condition, manual availability, and Lost-override history.

Migration `20260821_012_inventory_removal_lifecycle.sql` adds an Active/Archived lifecycle to bound research inventory and extends both book-copy and thesis audit histories with Archived/Deleted events and action reasons. Hard deletion is limited to never-used inventory rows; audit snapshots survive deletion through nullable `ON DELETE SET NULL` parent references. Any circulation, reservation, or audit history requires archive fallback, while active loans and reservations block both operations.

Research conditions use lowercase `good`, `fair`, `for_repair`, `damaged`, and `lost`. Non-Lost changes preserve availability. Lost alone is forced to `unavailable` by both the transactional service and database triggers. Manual availability accepts only `available` or `unavailable`; a Lost record cannot be republished until its condition is changed. Before any condition or availability mutation, the service resolves and locks the optional legacy `materials` row through the unique barcode, then blocks Borrowed/Overdue transactions with 422. Migration `20260820_010_research_inventory_circulation_sync.sql` synchronizes Lost/manual availability to that circulation row without adding a title-table foreign key; Lost also cancels pending/approved/ready pickup assignments. Student catalog reads use `availability_status='available'`. Thesis summaries, registers, CSV, and PDF reports query only `research_inventory`; book reports remain separate.

New publication requests now write `titles`, `authors`, `research_records`, and one independently accessioned `research_inventory` row in the same transaction. Migration `20260820_011_backfill_published_research_inventory.sql` makes older publications visible by retaining their unique `research_code` as the initial accession and barcode; it does not delete or reinterpret their normalized catalog metadata.

Migration `20260823_014_research_catalog_search.sql` adds the nullable `research_inventory.title_id` bridge, backfills older bound-copy rows, and indexes the normalized title/author/research ownership boundaries for student repository searches. `titles`, `authors`, and `research_records` remain the authoritative metadata model; `research_inventory` supplies copy-level shelf and access state. Student and faculty research APIs are GET-only and always return `viewOnly: true`; these records cannot enter borrowing carts or reservation workflows.

Category deletion is blocked while active physical copies, research records, or unbackfilled legacy materials remain assigned. The category reassignment service updates normalized `titles.category_id` and transitional `materials.category_id` in one transaction before deleting the old category.

Phase 3 migration Supabase `010` adds nullable `titles.archived_by_account_id` for new book archive actions; legacy archived titles keep a null actor. The Admin Book archive reads retained `titles`, `physical_copies`, `inventory_audit_events`, and `borrow_transactions`. Archiving a title blocks active requests, loans, and reservations, and makes linked legacy `materials` unavailable. `floor_plan_images` stores versioned image metadata and one current version; image bytes are in the Supabase `floor-plan-images` Storage bucket. The old `floor_plan_state`, `floor_plan_versions`, `floor_plan_events`, and `floor_plan_shelves` tables remain intact for possible future use. Category shelf labels remain managed through the category API.

### Circulation

- `borrow_transactions`: pending, borrowed, returned, and overdue activity.
- `circulation_override_events`: append-only staff confirmation audit for checkout warnings (Supabase `014`). Does not alter `borrow_transactions`.
- `reservations`: material waiting list and expiry status.
- `fines`: one fine record per borrowing transaction.
- `clearance_statuses`: one current standing row per user.

Borrowing triggers enforce:

- One active borrower per material.
- A maximum of two Borrowed/Overdue materials for Student users.
- No active-count limit for Faculty, Librarian, or System Administrator roles.
- Due time at 8:59 AM on the calendar day following `borrowed_at`.
- Material availability updates when borrowing and returning records change.

The reservation migration expands the queue lifecycle to `pending`, `approved`, `ready_for_pickup`, `claimed`, `cancelled`, and `expired`. `material_id` remains the requested catalog/circulation material and nullable `accession_id` identifies the physical `materials` row held for pickup. Ready reservations have a pickup deadline; expiration clears the accession and restores Reserved inventory to Available in one transaction.

Migration `20260823_015_cross_portal_circulation_sync.sql` adds the normalized cross-portal links without removing compatibility identifiers:

- `reservations.book_title_id` and `assigned_physical_copy_id` link queue entries to the authoritative title and accessioned copy.
- `borrow_transactions.physical_copy_id` links circulation history directly to the scanned copy.
- `book_titles` and `borrow_records` are read-only compatibility views; writes continue through `titles`, `physical_copies`, `reservations`, and `borrow_transactions`.
- `admin_notifications` is the shared operational inbox appended in the same transactions as reservation, checkout, cancellation, and return events.
- `library_closed_days` supplies configurable campus closures to the next-operating-day due-date calculation.

Normalized login accounts are linked to operational `users.user_id` values during the migration. New Student registration now creates and links both records transactionally, allowing the JWT account identity to participate in foreign-key-protected circulation workflows.

Checkout locks the borrower, copy, open transactions, and first waiting reservation before writing. Students are capped at two distinct active book titles across loans and reservations; Faculty bypass this cap. Successful checkout fixes the due time at 8:59 AM on the next operating day and synchronizes both normalized and legacy availability rows. Cancellation compacts later queue positions. Return either restores the copy to Available or assigns it to the first waiting request as Ready for Pickup and emits the user/admin notifications in the same commit.

Migration `20260823_016_book_cart_checkout.sql` adds grouped online checkout requests without creating a second writable circulation ledger. Each cart item becomes a `borrow_transactions` row in `Pending` state with a shared UUID `request_group_id`; the `borrow_records` compatibility view exposes that state as `pending_claim`. Submission locks all candidate copy rows, assigns exactly one available, active, non-Lost/non-Damaged book copy per title, changes normalized and legacy availability to `Reserved`, and appends one `borrow_request_submitted` administrative alert in the same transaction. Student capacity is calculated across distinct pending/active loans and pending/approved/ready reservations before insertion; Faculty bypass the two-book cap. At the counter, scanning an assigned barcode converts the existing Pending row to Borrowed instead of creating duplicate history.

Migration `20260823_017_book_circulation_material_bridge.sql` backfills `physical_copies.material_id` for normalized books created without their required circulation compatibility row. New book publication now creates or reuses the matching `materials` Book row in the same transaction before inserting the physical copy. Student catalog availability counts copies with an active lifecycle, an Available state, and a material bridge. Condition is separately audited and does not hide or block Good, Fair, For Repair, or Damaged copies while a librarian keeps them Available. Lost remains the sole automatic exception and is forced to Unavailable before catalog or checkout selection.

Migration `20260823_018_bulk_copy_labels.sql` adds Base64 QR image storage to each normalized physical copy and a year-scoped `barcode_sequences` ledger. Bulk registration locks the current year row, reserves one contiguous serial range, and creates a separate `materials` compatibility row and `physical_copies` row for every requested copy under the same `titles.title_id`. Institutional identities use `STIORMOC<year><six-digit sequence>` barcodes and `STI-ACC-<year>-<six-digit sequence>` accession numbers. The existing `physical_copy_id` remains the canonical primary key; exact unique indexes `idx_unique_barcode` and `idx_unique_accession` are the final storage-level collision barrier.

Migration `20260823_019_existing_book_asset_code_backfill.sql` adds `physical_copy_asset_code_history`, preserving the prior barcode and replacement mapping whenever legacy book copies receive institutional codes. Run `npm run db:backfill:book-codes -w @sti-library/api -- --apply` after migrations. The operation obtains a database advisory lock, locks every normalized book-copy row in one transaction, reserves a contiguous year sequence, synchronizes the linked legacy `materials.barcode`, generates the Base64 QR payload through the production label renderer, and rolls back the complete batch if any copy fails. Running without `--apply` is a read-only preview; already compliant copies are left unchanged.

QR label data is an administrative inventory attribute. Admin/Librarian asset queries may read it and download a rendered PNG; catalog/cart copy queries are barcode-only and exclude `qr_code_data` from both SQL selection and JSON serialization. Both paths use the indexed physical-copy primary key or unique barcode lookup.

Reservation creation counts distinct active Student books across waiting states (`pending`, `approved`, `ready_for_pickup`) and borrowing states (`Pending`, `Borrowed`, `Overdue`). A claimed reservation is represented by its authoritative open borrowing transaction so it is counted once and stops consuming capacity after return. Students stop at two; Faculty bypass the cap. A user cannot hold concurrent reservations for the same material, ISBN, or normalized title, and cannot reserve a title already present in their pending checkout, borrowed, or overdue transactions. The same-title guard is repeated during administrative approval and ready-for-pickup transitions so a stale queue row cannot advance after the user obtains the book through another path.

Migration `20260902_030_clearance_notifications_announcements.sql` adds the nullable `titles.purchase_price` acquisition value and the lost-book reporting workflow. Borrowers may report only their own Borrowed/Overdue transaction. Confirmation snapshots the acquisition price as the replacement charge, marks the copy Lost/Unavailable, stops further overdue escalation for that confirmed loss, and preserves the report and payment state in `lost_book_reports`. Legacy titles without a price require staff to enter the replacement charge during confirmation. Rejection restores the ordinary active-loan path. No report or charge row is deleted.

### Clearance

- `clearance_statuses` remains a refreshable current-standing cache and is never the sole source of truth.
- Live clearance reads derive blockers from Borrowed/Overdue transactions, unpaid `fines`, and unpaid confirmed `lost_book_reports` replacement charges.
- `clearance_overrides` preserves every documented Cleared/Not Cleared exception, its applying staff member, optional expiration, and any later revocation reason and actor.

Student clearance payloads expose the precise unreturned titles, due dates, computed overdue hours, fine calculation basis, lost-book replacement charge, and total outstanding amount. Admin/Librarian clearance reads use the same computation. Applying or revoking an override never changes or removes the underlying loan, fine, loss, or payment record.

### Attendance

- `attendance_logs`: attendance date, legacy time in/out fields, exact check-in/check-out timestamps, visit reason, scan method, credential reference, responsible staff, and an idempotent entry request ID.
- `attendance_qr_credentials`: one revocable, versioned, permanent credential per library user. The QR contains an opaque public ID and an HMAC-derived secret; personal data and passwords are never embedded.
- `library_capacity_changes`: append-only before/after capacity changes with the staff actor, time, and required reason.
- `academic_terms`: administrator-configured academic-year and semester date ranges used by semester attendance filters and reports.

Migration `20260828_024_admin_attendance_reporting.sql` expands attendance purposes and adds date/presence and purpose/date indexes. Attendance reporting remains read-only and treats `attendance_logs` as immutable operational history. Daily, weekly, monthly, and semester views share the same filter contract; semester ranges are resolved from `academic_terms` instead of hard-coded calendar assumptions. The Admin Active Users directory is derived from normalized `accounts` rows whose `account_status` is exactly `Active` and never exposes password hashes, tokens, or QR secrets.

Migration `20260923_039_static_attendance_qr_and_capacity.sql` adds permanent downloadable QR passes, exact timestamp analytics, audited live capacity changes, and scan provenance without removing legacy attendance fields. New registrations issue the credential inside account creation, existing users are backfilled by `db:backfill:attendance-passes`, and the pass is reconstructed only with the stable `ATTENDANCE_QR_SECRET`. Check-in locks the singleton capacity setting, rejects duplicate open visits and full-capacity entry, inserts an idempotent log, then returns the role-specific confirmation. The saved user image works offline; the staff scanning device still requires an HTTPS connection to the API.

### Printing

- `print_requests`: protected file metadata, copies, pages, paper size, server-calculated price, cash payment state, queue status, assigned printer, and processor.
- `printers`: named physical printer assets with manually controlled `Online`, `Offline`, or `Unavailable` operational state. No hardware telemetry is assumed.
- `print_pricing_rules`: active server-side price per page by print type and paper size.
- `print_status_history`: append-only request-state audit history.
- `print_cash_payments`: one counter-cash receipt record per print request. Online payment and GCash are not part of the current printing implementation.
- `print_payment_receipts`: an immutable digital receipt snapshot generated with each printing cash payment. It stores its own `PR-...` receipt number and verification code and is deliberately separate from `fine_payment_receipts`; printing receipts do not affect fines or clearance.
- `ink_repository`: per-printer cartridge/color definitions whose authoritative stock is the whole-number `available_bottles` value. Legacy percentage columns remain only for backward compatibility.
- `ink_stock_movements`: append-only bottle restock, issue, adjustment, and reversal records.
- `bond_paper_stocks`: current paper quantities by Short, A4, and Long size. `unopened_reams` is authoritative for the manual physical-stock workflow; `remaining_reams` remains a legacy compatibility field.
- `paper_replenishments`: normalized history of quantities and expenses.
- `paper_stock_movements`: append-only restock and manual ream-opening records with activity codes and before/after balances. Historical fractional print allocations remain preserved as legacy audit rows.

Migration `20260828_025_printing_service_and_bottle_supplies.sql` supplies this contract. Uploaded PDF/DOCX binaries remain outside the relational database; only the sanitized original name and generated storage path are stored. New hosted uploads use the private Supabase `printing-documents` bucket. Ink is updated manually by bottle and paper by ream. The application does not estimate ink remaining inside an opened bottle and never changes printer status from imagined consumable telemetry.

Migration `20260828_027_manual_printing_workflow.sql` removes printer hardware from the active request workflow without destructively dropping legacy printer references. `printing_service_settings` is the single administrative switch for accepting student requests and defaults to enabled, so a deployment with zero printer rows remains operational. Librarians download protected request files and print them manually; every download is recorded in `print_file_download_audit`. Ink remains manual whole-bottle inventory, and paper restocks are explicit whole-ream input movements. Legacy `print_requests.printer_id`, `printers`, and optional `ink_repository.printer_id` remain nullable compatibility fields and are not shown in the active interface.

Migration `20260828_028_printing_financial_overview.sql` records required `unit_cost_per_bottle` and `unit_cost_per_ream` values on restocks and adds reporting indexes. Restocking is allowed whenever supplies are needed, stock carries forward, and the server calculates quantity multiplied by unit cost.

Migration `20260828_029_printing_stock_audit_separation.sql` separates cash revenue from stock expenses and makes physical consumption explicit. Loading ink deducts exactly one unopened bottle; opening paper deducts exactly one unopened ream. Both actions use row locks and append the responsible staff account, timestamp, activity code, and before/after balance. Starting a print job no longer deducts fractional paper, preventing a manual ream-opening action from double-counting the same supply. Revenue reports use `print_cash_payments` and include paid requests, sheets, copies, and total revenue. Stock-expense reports use restock movements only and contain no revenue, net result, or profit-margin fields.

Migration `20260923_040_printing_digital_receipts.sql` creates one printing-only digital receipt for every successful cash printing transaction and backfills receipts for existing print cash payments. The receipt snapshots the user, document configuration, amount, receiver, and payment time so later profile changes cannot rewrite the historical receipt. Users view and download these receipts inside Printing Service; administrators view them from the printing queue and can search by receipt number or verification code.

### Notifications

- `notifications`: per-user in-app delivery for due reminders, overdue penalties, reservation lifecycle changes, printing updates, library closures, announcements, and lost-book decisions. `dedupe_key` is unique per user so repeat worker executions cannot duplicate a milestone. User deletion sets `deleted_at`; the row stays hidden while preserving the deduplication record so the same milestone is not recreated.
- `announcements`: Admin-authored immediate or scheduled campus posts. Only the JWT `Admin` role may create them; all active operational users receive the published notification.
- `announcement_revisions`: immutable initial publication snapshots and future recorded revisions.
- `library_operating_schedule`: Asia/Manila weekly opening hours; `library_closed_days` remains the dated exception ledger.

The notification worker runs within the modular monolith and uses database uniqueness rather than a message broker. It creates 12-hour and 1-hour due reminders, overdue alerts, one notification per reservation/print status, seven-day closure notices, and scheduled announcement fan-out. Read state is owned by the recipient and does not delete the notification.

### Live dashboards

- `library_profile_settings`: the single configurable library name, physical seat capacity, information text, and optional map asset path used by both dashboards.
- `library_operating_schedule` and `library_closed_days`: authoritative weekly hours and dated closure exceptions shown to users.
- Admin dashboard totals are read-only aggregates from `physical_copies`, `borrow_transactions`, `accounts`, `attendance_logs`, `reservations`, fine/payment ledgers, and `admin_notifications`.
- Student/Faculty dashboard data is scoped through the authenticated `accounts.user_id` bridge. It reads active loans, reservations, print requests, notifications, announcements, clearance, and recommendations without persisting derived dashboard totals.

Migration `20260904_033_dashboard_library_profile.sql` adds only the configurable library profile row. Occupancy is computed from today's attendance rows whose `time_out` is null; active users means active Student/Faculty accounts, not currently connected browser sessions. Student recommendations require an available active copy, exclude the user's current loans/reservations, and prioritize recent borrowing by the same program before falling back to overall demand.

## Referential-action policy

- Use `RESTRICT` for users, materials, borrowing records, attendance, and print requests whose history must remain.
- Use `SET NULL` for optional staff/asset references when the related staff account or printer can be removed without invalidating the record.
- Use `CASCADE` only for tightly owned child data such as clearance rows, notification rows, fine rows owned by transactions, and paper replenishments owned by a paper-stock definition.

## Money, dates, and booleans

- Money uses `DECIMAL(10,2) UNSIGNED`; never use floating-point types.
- Event timestamps use Postgres `TIMESTAMP`.
- Store one application timezone policy consistently. The current campus display timezone is Asia/Manila.
- Booleans use `TINYINT(1) UNSIGNED` with `0` and `1`.

## Fine calculation contract

Fine records store the basis, overdue units, rate, policy cap snapshot, resulting amount, finalization time, and current derived payment status.

- After the 8:59 AM cutoff on the due date: PHP 2.00 per overdue hour.
- Starting the following day: switch to PHP 10.00 per overdue day.
- Daily calculations count configured library operating days and exclude campus closures.
- The active policy caps one overdue fine at PHP 500.00 unless a later policy version changes that amount.

The application service calculates the fine and writes the audit inputs. The database does not calculate elapsed operating hours because campus holidays and operating-day rules belong in a configurable policy service. Overdue fines continue accruing until the item is returned or its loss is confirmed; staff cannot collect or adjust a changing balance.

Migration `20260902_031_cash_fines_and_receipts.sql` implements the current cash-only fines scope:

- `fine_policy_versions` versions hourly, daily, and maximum-penalty policy values. Supabase `038_fine_policy_maintenance.sql` (applied 2026-11-18) adds `change_reason` and value checks; Librarians publish new versions from the Fine rules page (`/api/v1/admin/fine-policies`), and each overdue fine uses the version in force on its loan's due date.
- `fine_infractions` documents non-circulation incidents and the staff member who issued them.
- `fine_payment_receipts` is an immutable cash receipt header with a unique receipt number, idempotency key, receiving staff member, and reversible audit state.
- `fine_payment_allocations` applies one receipt to fine or lost-book balances and snapshots each before/after balance. Fine payments may be partial; lost-book replacement charges require full payment.
- `fine_adjustments` preserves documented waivers, reductions, and voids without overwriting the assessed amount.

Online payment, GCash, and CSV fine export are intentionally outside the current implementation. Fine audit reports and student receipts are generated as PDF files from the database ledger. Reversing a receipt never deletes it; the reversal actor, time, and reason remain visible, the allocated balances are recomputed, clearance is refreshed, and the affected user is notified.

Migration `20260902_032_infraction_fine_trigger_compatibility.sql` updates the legacy fine-integrity triggers for the nullable transaction contract. Overdue fines with a `transaction_id` still derive and protect their user from the authoritative borrowing transaction. Standalone behavioral infractions have no borrowing transaction, so their explicitly selected Student/Faculty `user_id` is preserved instead of being replaced with `NULL`.

## Schema-change procedure

1. Write one new hand-written Postgres file in `database/supabase/` with the next number (see the tracker in `.cursor/agent-protocol.md`). Never edit an applied file.
2. Preserve table and column meanings used by the API.
3. Test it against a disposable database before applying it to Supabase.
4. Update the tracker, `database/supabase/README.md`, this context and the API documentation.

Apply a reviewed file with `npm run db:supabase -w @sti-library/api -- <file>`; never edit an already-applied migration—add a new numbered file instead.

Migration `20260824_020_borrow_request_cancellation.sql` extends pending online-cart transactions with the terminal `Cancelled` state, cancellation timestamp, cancelling operational user, and reason. Student/Faculty owners and Admin/Librarian staff share `PUT /api/v1/circulation/requests/:id/cancel`; the service locks the request and copy, verifies ownership or staff authority, permits cancellation only from `Pending`, and restores usable copies in both `physical_copies` and `materials` within the same transaction.

Migration `20260824_021_reservation_desk_fulfillment.sql` adds the nullable, unique `borrow_transactions.reservation_id` link. Moving the queue head to `ready_for_pickup` reserves one accessioned copy and creates one linked `Pending` counter claim; it never creates an active loan. Only Admin/Librarian staff may call `POST /api/v1/circulation/fulfill-claim`, which locks the presented borrower, linked pending claim, ready reservation, and scanned barcode before atomically changing the transaction to `Borrowed`, the reservation to `claimed`, and the copy to `Borrowed`. The overdue worker evaluates the 8:59 AM cutoff, moves elapsed loans to `Overdue`, upserts their fine, marks clearance `Not Cleared`, and appends an administrative alert.

Migration `20260824_022_reconcile_stale_borrowed_copies.sql` repairs legacy `Borrowed` availability flags only when no authoritative Pending/Borrowed/Overdue transaction and no ready-for-pickup reservation owns the copy. It then synchronizes the compatibility `materials` row. Active holds and circulation history are never removed.

Migration `20260824_023_research_asset_qr.sql` adds `research_inventory.qr_code_data`. New research/thesis publications have no category, always begin in `good` condition, select a shelf from the currently managed location list, and reserve one value from the shared year-scoped barcode sequence. The API generates both `STIORMOC<year><sequence>` and `STI-RES-<year>-<sequence>` identities and stores the high-density QR payload. Research remains view-only and never receives a `materials` circulation row. The publication response provides printable/downloadable QR and barcode labels.

Physical book and research/thesis removal requires the copy condition to be `Lost`. Borrowed/Overdue transactions and active reservations remain stronger locks and must be resolved first. A Lost copy with circulation or inventory audit history is archived rather than hard-deleted so its historical references remain intact; the student catalog and active inventory queries exclude the archived row. Student-safe catalog, cart/history detail, and reservation payloads expose condition text without exposing administrative QR data. Reservation condition follows the specifically assigned physical copy when available and otherwise reports the source copy condition while assignment is pending.

Book title covers remain file-backed metadata through `titles.cover_image_path`. Administrative bulk entry accepts a validated JPEG, PNG, or WebP image up to 2 MB. Hosted uploads use the public Supabase `book-covers` bucket. Student catalog responses expose the public image URL or path.

Migration `20260906_035_floor_plans.sql` adds the editable library floor-plan contract:

- `floor_plan_shelves` gives every managed shelf a stable numeric identity while retaining its human-readable label. Existing nonblank locations from physical books, categories, and research inventory are imported without changing their current assignments.
- `floor_plan_state` stores one private administrative draft, one separately published student-facing layout, and an optimistic revision number. A saved draft never changes the published map.
- `floor_plan_versions` stores an immutable snapshot for each publication. Restoring a version creates a new draft and retains current shelf labels and book assignments.
- `floor_plan_events` records the staff actor and event details for draft saves, publications, shelf creation, restores, category shelf synchronization, and permitted copy transfers.

The visual layout is validated application-side and stored as bounded JSON text as text (the original MySQL 5.6 baseline had no native JSON type). Areas contain dimensions and an optional controlled image path; objects contain type, position, size, rotation, label, note, and an optional stable shelf ID. Physical-copy location remains backward-compatible through `physical_copies.shelf_location`. Publishing a renamed managed shelf updates that label in `floor_plan_shelves`, `physical_copies`, `materials`, `research_inventory`, and category defaults in one transaction. A populated shelf cannot be removed from a published layout until its assigned items are transferred.

Migration `20260906_036_reconcile_category_floor_plan_shelves.sql` safely imports category locations created after the first floor-plan migration as managed, unplaced shelves. Category creation and editing now require an existing managed shelf; they never create arbitrary location strings.

Migration `20260907_037_category_shelf_authority.sql` makes a category's selected managed shelf the authoritative home location for its active physical books and linked research inventory. It reconciles existing copy locations and their compatibility `materials` rows without rewriting historical audit snapshots. Every later category save repeats this synchronization transactionally, including when its shelf label did not change. Category reassignment moves the combined inventory to the target category shelf, and new book creation ignores a client-provided alternate location in favor of the locked current category shelf.

Administrators can also reassign one normalized `titles` row from the Unified catalog results table. The service locks the title and target category, verifies optimistic `row_version`, updates `titles.category_id`, synchronizes all active `physical_copies` plus their compatibility `materials` rows (or active linked `research_inventory` rows), and appends a `floor_plan_events` audit entry in one transaction. It does not update borrowing, reservation, condition, or availability fields.

Migration `20260907_038_shelf_grid_locations.sql` adds the first detailed shelf-position contract. Every managed shelf has a configurable `column_count` and `row_count` (default 3 by 5, bounded to 1–12 by the API). Categories store a default `shelf_column` and `shelf_row`; active physical books and research inventory inherit that compartment whenever the category is saved or a title is reassigned. Existing records are backfilled to Column 1 / Row 1 without changing their shelf labels. Reducing a shelf grid is rejected while a category or active inventory record occupies a compartment that would be removed. The published floor plan renders these dimensions, and student location links may highlight the exact shelf compartment while preserving availability, circulation, and condition state.

## Revision Phase 1 — current local auth contract (2026-10-10)

2026-10-16: QA role drift on retained account 5 was repaired under explicit owner instruction. Both account and linked user now have canonical Librarian authority again; credentials/history remain intact and earlier sessions/recovery grants were revoked. No product schema change or migration replay. See [repair evidence](revision-phase1-role-repair-20261016.md).

- School-ID login accepts `portal=user|personnel` and resolves the stored `accounts.role`; the optional legacy `login_as` is a portal compatibility hint, never a grant of permissions. `/staff` is the unlisted React personnel login; `/admin/login` redirects there.
- Librarian is the main library administrator, including Users, User Archive, registration/photo reviews and administrative notifications. On 2026-10-12 the owner consolidated `ADMIN-PORTAL-001` (account/user 5) into canonical Librarian role 2 and archived `LIB-TEST-001` (account 47/user 35). This supersedes the separate active technical Admin fallback. Original IDs, credentials, profile data and historical actor links are preserved; both authentication versions were incremented and recovery grants expired. Historical Admin role/schema compatibility remains. See [consolidation record](admin-librarian-account-consolidation.md). Staff cannot manage accounts, approve pictures, adjust fines or alter catalog/policies. User profiles remain owner-editable; email/School ID are fixed.
- Applied `020_revision_phase1_password_recovery.sql` creates `account_recovery_challenges`, keyed to accounts, with an opaque UUID, account-version binding, HMAC code/token digests, expiries, attempts and lock time. RLS is enabled; `PUBLIC`, `anon` and `authenticated` have no table privileges. Access is through the private API connection only.
- Recovery targets active Student accounts using their stored school email. Code lifetime 10 minutes; three wrong codes lock recovery for 15 minutes; verified reset token lifetime 5 minutes. Resends preserve wrong-attempt counts. A reset changes both account/user password hashes and increments both auth versions in one transaction, consuming the recovery token. JWT/cookie guards reject earlier versions. Ordinary login is not locked by recovery failures.
- The live database also has externally managed `password_reset_otps` and `account_password_history` plus policy/circulation/stocktake/job migrations through `019`. This checkout does not contain their migration sources. Their meanings/data were preserved; no whole-directory replay was performed.
- See [local implementation record](revision-phase1-local-implementation.md) for acceptance evidence and limitations.


## Main integration — 2026-10-11

The main branch was reconciled with the current revision permission model and phase workflows. Borrowing policy management uses the Librarian workspace; prior login sessions are invalidated when a new login succeeds. The former reference directory is preserved in Git history. Checksum-matched applied sources now live under `database/supabase/`. See `docs/main-branch-integration.md`.


## October 16 revisions — applied contract (2026-10-17)

Migration `029_october16_revisions.sql` is applied individually. Enrollment draft `028` remains unapplied. The next unused Postgres number is `030`; MySQL remains reference `048` / next `049`. These additions target the active hosted Postgres deployment; the MySQL tree remains the earlier rollback reference.

- `login_attempt_windows` stores HMAC account/identifier keys, serialized failed-password counts and a ten-minute pause after eight wrong passwords. School-ID and legacy email aliases share the same account budget. Warnings appear with three, two and one attempts remaining.
- `login_otp_challenges` binds a six-digit HMAC code to an account version and opaque UUID. Every Student and Faculty login needs a code before receiving a token. Codes expire after ten minutes; resends wait sixty seconds, preserve failed attempts and replace older codes. Three wrong codes pause new challenges for ten minutes. Verification consumes the code transactionally. Staff/personnel use their existing credentials without the Student/Faculty OTP step.
- `library_login_sessions` stores account/version-bound JWT session IDs and last human activity. All protected Postgres JWT requests require a current session with activity within ten minutes. The browser warns during the final minute, coordinates same-account activity across tabs, and silently renews tokens during actual interaction. Background data polling does not renew activity. Older JWTs require one fresh login; passwords are unchanged.
- `clearance_semester_schedules` stores one nullable deadline per academic term, a concurrency version, updater and update time. Only an active Librarian can edit it. `clearance_schedule_events` retains the previous and new deadline and actor for every saved change. All five new tables have RLS enabled and browser-role access revoked.
- Student clearance requirements and operational borrowing restrictions continue to use existing circulation/fine records. A scheduled deadline controls the Student-facing overdue warning; it does not clear obligations or change borrowing permission. Faculty do not inherit the Student semester deadline.
- New Postgres loans use the configured number of calendar days and retain the handover clock time in Philippine time. Closed due dates advance to the next open date at that same time. Existing recorded deadlines are preserved. Loan timestamp reads explicitly resolve the Manila time zone independently of the server host time zone.
- My Books reads the owner's complete borrowed-title collection independently of paginated transaction history. Waiting requests remain in Requests & reservations. Cart Check Out continues to submit for staff handover; it does not create an early loan.
- Printing invoices are derived from saved requests, with stable `PRINT-INV-` request identifiers, recorded charges and current payment status. They are available before payment. Existing payment records remain separate and unchanged; the general archived invoice module is not reactivated. Paper-size changes and kiosk work remain excluded.

Implementation and verification evidence is tracked in `docs/october16-revisions-implementation.json`; no new Markdown implementation plan was created.

## Student enrollment and Semester Archive — applied (2026-11-09)

Applied Postgres migration `031_semester_enrollment.sql` supersedes draft 028. Existing account and academic-term structures retain their meanings.

- `enrollment_semesters` records the single active enrollment term, both locked end times, and closure actors and timestamps. These records are separate from the reporting and clearance calendar.
- `enrollment_roster_imports` and `enrollment_roster_students` store validated versions. The latest complete roster and later partial updates determine enrollment. An upload does not create or reactivate an account.
- `enrollment_semester_members` preserves the account and Student ID for the Semester Archive. Closure saves each status and revokes sessions. The closure version identifies accounts eligible for restoration with a matching next-term roster and successful password and email verification.
- `enrollment_signup_challenges` binds hashed codes and one-time password setup grants to the effective roster row. A returning student's login challenge is bound to the active semester via `login_otp_challenges.restoration_semester_id`. New enrollment tables use RLS and are accessible through the private API.
- Enforcement requires Postgres and `ENROLLMENT_ROSTER_ENABLED=true`. The first semester start switches Student registration and new borrowing to the roster. The server enforces the cutoff even if a job is delayed. The existing job runner or a subsequent enrollment overview saves scheduled closure.

### Account setup without a review queue — local implementation

- Public signup uses the active Student roster. Existing Faculty accounts continue to sign in with a password and school email code. New Faculty signup is paused.
- Admin and Librarian can create Staff accounts from Users. Setup records a `StaffAccountCreated` audit event and generates a private random credential. The Staff member sets a password through the personnel login page. Existing password-recovery challenges also handle this Staff flow, limited to active Staff accounts created through the new setup.
- New profile pictures publish on save. The storage bucket remains private, and the existing `Approved` storage status marks the published image for compatibility. Previously submitted pictures remain in history. Users can select and save an older pending picture again.

## Remembered browser sign-in (2026-11-10)

Postgres migration `032_login_devices.sql` was applied individually on 2026-11-10. Branding 033 is pending review. The API reads the new fields only when `LOGIN_DEVICES_ENABLED=true` on Postgres.

- `library_login_sessions` stores the browser token hash and optional seven-day deadline alongside the existing account version, last activity and revocation time. A browser-session cookie identifies an ordinary sign-in. It can resume within the existing ten-minute inactivity limit.
- `login_otp_challenges.remember_device` binds the Student or Faculty choice to the verified challenge.
- `login_device_switches` stores private, hashed two-minute confirmations tied to the account version and the session they can replace. The account lock serializes switches, resumptions and revocations.

## Violation rules — migration 074 (applied 2026-11-20)

`violation_categories` (category_id, name unique, description, warnings_before_fine 0-3 default 2, fine_amount, is_active, sort_order, updated_by_account_id, timestamps) replaces the fixed category lists. Seeded with Noise, Eating or food and Other conduct at PHP 50.00 and 2 warnings (defaults, editable in Library setup). `conduct_students.category` and `conduct_incidents.category` now reference `violation_categories(name)` instead of a CHECK list; the name is locked once a category has records and categories are retired with `is_active`, never deleted. `conduct_incidents.source` is `Recorded` or `Paper log`; a paper-log row never has a `fine_id`. `conduct_incidents.action` still accepts `Final warning` for rows saved before this change. `conduct_students` is no longer written but still counts toward a person's warnings. RLS is on and browser roles have no access.

### Migration 075 (applied 2026-11-20)

`violation_categories.fine_amount` is limited to four digits: `CHECK(fine_amount>0 AND fine_amount<=9999.99)` replaces the 074 limit of 999999.99. The API and Library setup enforce the same limit. A category with no records can now be deleted for good (`DELETE /api/v1/admin/violation-categories/:id`); the foreign keys from `conduct_incidents` and `conduct_students` refuse the delete once any record uses it, so a used category is retired instead.

### Migration 076 (applied 2026-11-20)

`violation_settings` is one row (`settings_id` = 1) holding `max_fine`, the highest fine any violation category may have (default 9999.99, editable in Library setup -> Violation rules; the API refuses a limit below an existing category fine). `violation_categories.fine_amount` keeps only a hard database ceiling of 999999.99. RLS is on and browser roles have no access.

## Record-Only GCash Payments — migration 092 (applied 2026-12-08)

- `gcash_payment_settings` gains `account_name` (default `'STI College Ormoc Library'`), `mobile_number` (`^09[0-9]{9}$`), `qr_storage_key` (private `payment-proofs/` object key), `qr_updated_at`, and `instructions`.
- `gcash_payment_submissions` stores one borrower GCash receipt submission per single obligation (`print_request_id`, `fine_id`, `lost_book_report_id`, or `service_charge_id` via `num_nonnulls(...) = 1`), with 13-digit `gcash_reference`, optional `sender_mobile`, private `receipt_storage_key`, `mime_type`, `byte_size <= 3145728`, `sha256`, `review_status` (`Pending`, `Verified`, `Rejected`, `Cancelled`), and `request_key` idempotency. Partial unique indexes enforce at most one `Pending` submission per target bill and unique `gcash_reference` among `Pending` submissions.
- `gcash_payment_events` is the append-only audit log (`Submitted`, `Cancelled`, `Verified`, `Rejected`, `ReceiptReversed`).
- `print_payment_receipts`, `fine_payment_receipts`, and `library_service_cash_payments` gain `gcash_reference` (`CHAR(13)`), `gcash_submission_id` (unique FK), and partial unique indexes on `gcash_reference` where `receipt_status = 'Issued'`. `library_service_cash_payments` gains `payment_method` (`Cash` | `GCash`). `print_payment_source` and `fine_payment_source` check constraints allow `confirmation_source = 'Staff'` with `payment_method = 'GCash'` and `transaction_fee_centavos = 0`, preserving `Legacy` and `Xendit` rows untouched.
- RLS is enabled on `gcash_payment_submissions` and `gcash_payment_events`; all privileges are revoked from `PUBLIC`, `anon`, and `authenticated`.

## Printing Refunds, Proof Receipt Delivery & Lost-Book Rules — migration 093 (applied 2026-12-08)

- `print_payment_refunds` records borrower- or librarian-initiated printing refunds (`Cash` or `GCash`) with strict state machine constraints (`Requested`, `Approved`, `Completed`, `Rejected`, `Cancelled`), `request_key` idempotency, at-most-one open refund per `print_request_id`, and unique completed 13-digit `gcash_refund_reference` plus private `proof_storage_key` (`payment-proofs/`).
- `print_payment_refund_events` is the append-only audit log (`Requested`, `Cancelled`, `Approved`, `Rejected`, `Completed`, `ReceiptSent`).
- `payment_receipt_deliveries` records admin/staff proof receipt deliveries targeting exactly one issued receipt or completed printing refund (`num_nonnulls(print_receipt_id, fine_payment_receipt_id, service_payment_id, print_refund_id) = 1`), delivery channel (`InApp`, `Email`, `Both`), `email_status` (`NotRequested`, `Sent`, `Failed`), optional note, and optional private staff proof image.
- `lost_book_settings` (seeded singleton, `CHECK (allow_replace_copy OR allow_pay_book_price)`, optional `replacement_deadline_days` 1–90) and `lost_book_setting_events` store versioned Library setup rules for lost-book settlement.
- RLS is enabled on all five new tables; all table and sequence privileges are revoked from `PUBLIC`, `anon`, and `authenticated`.
