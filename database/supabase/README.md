## Account terms rollout — 2026-12-11

`097_account_terms_acknowledgment.sql` is written on `revision/accounts-backend`, **not applied**. It adds approved terms versions, immutable account acknowledgments, and a disabled policy. No legal content is seeded. First enablement preserves all existing accounts; later Student/Faculty accounts require acceptance of the current version. Operations owns `098`; next unreserved number is `099`. Latest recorded applied remains `096` in the current tracker. Apply only reviewed individual files after separate owner authorization. See `docs/defense-revisions/accounts-contract.md` for configuration, rollback, and integration.

## Hosted-system integration — 2026-11-20

Application source matches hosted deployment `dpl_8SSF1zDLKLbi4y6tHoKBB4nkSVe5` for Student, Faculty, Staff, Librarian and Admin. Existing main migration bytes are preserved. Latest applied migration **076** (`074_violation_categories.sql`, `075_violation_fine_four_digits.sql` and `076_violation_fine_limit_setting.sql`, all applied 2026-11-20 with Ethan's go-ahead), next unused **077**; no migration is run by merging. See `docs/plans/2026-11-20-hosted-system-main-merge.md` for checks and source boundaries. Older deployment/tracker notes below are historical.

-- ============================================================================
-- STI College Ormoc Integrated Library Management System — Supabase / Postgres schema drafts
-- ============================================================================
-- Status: Postgres is the only schema. 001-002 were converted from the retired MySQL tree,
--         plus curated MAIN product gap-fill for migrations 033–040.
-- Apply a reviewed file with: npm run db:supabase -w @sti-library/api -- 009_inventory_audit_orphan_history.sql
-- Requires DATABASE_URL=postgresql://… in apps/api/.env
--
-- Files:
--   001_from_baseline.sql                 — converted mysql56-schema
--   002_from_migrations.sql               — draft from MySQL migrations (partial)
--   003_readiness_gapfill.sql             — curated gap-fill
--   004_inventory_audit_action_reason.sql — readiness column
--   005_main_product_gapfill.sql          — MAIN 033–040 (profile, soft-delete,
--                                           floor plans, shelf grid, attendance QR,
--                                           printing receipts)
--   006_print_request_timestamps.sql      — print_requests started_at/ready_at/etc.
--   007_security_invoker_views.sql        — borrow_records / book_titles SECURITY INVOKER
--   008_cutover_schema_gaps.sql            — missing category description and asset-code history ledger
--   009_inventory_audit_orphan_history.sql  — nullable copy link for Deleted audit snapshots
--   010_phase3_archive_floor_image.sql      — archive actor and published floor image history
--   011_phase2_user_management.sql          — account auth versions and Admin management audit
--   012_phase2_book_quotations.sql           — private quotation history and lost charge resolution (applied)
--   013_phase2_job_runner.sql                — durable scheduled-run lease and metrics (applied)
--   014_phase2_invoices.sql                  — separate gated invoice ledger (applied)
--   015_phase6_registration_roles.sql        — pending verified accounts, Staff role, and avatar reviews (applied)
--   016_phase6_legacy_student_account_links.sql — backfill missing Student/Faculty login links (applied)
--   020_revision_phase1_password_recovery.sql — server-only hashed recovery challenges (applied)
--   021_revision_phase3_catalog.sql           — private import review, richer catalog, managed foundations and digital PDF metadata/bucket (applied)
--   022_revision_phase4_attendance.sql        — attendance policy, events, scan receipts and checkout provenance (applied)
--   023_revision_phase5_desk_circulation.sql   — in-library use and deduplicated desk confirmations (applied)
--   024_revision_phase5_reading_materials.sql  — native physical thesis links for in-library use (applied)
--   074_violation_categories.sql          — maintained violation rules, paper-log source on conduct incidents (applied 2026-11-20)
--   075_violation_fine_four_digits.sql     — violation fine limited to PHP 9,999.99 (applied 2026-11-20)
--   076_violation_fine_limit_setting.sql   — highest violation fine is a Library setup setting (applied 2026-11-20)
--   078_app_role_manila_timezone.sql      — app role session time zone Asia/Manila; the transaction pooler drops the startup option (not yet applied)
--   079_copy_conditions.sql               — library-defined book conditions behaving like a base condition (not yet applied)
--   080_unassigned_copy_shelf.sql         — copies may have no shelf yet (Unassigned) (not yet applied)
--   081_shelf_ddc_range.sql               — optional DDC range per shelf for shelf suggestions (not yet applied)
--   082_lost_book_replacement.sql         — when a lost book's replacement copy arrived and who received it (not yet applied)
-- Latest applied migration: 039_category_record_kind.sql (live ledger checked 2026-11-14).
-- Unapplied payment drafts: 040_online_payment_foundation.sql and
-- 041_xendit_checkout_confirmation.sql, 042_payment_counter_and_cancellation.sql and 043_payment_reconciliation.sql are pending review.
-- 033–039 are applied. Payment drafts 040–043 remain unapplied. Next unused number: 044.
-- 031_semester_enrollment.sql supersedes the removed, unapplied 028 draft.
-- Preserve the original bytes of applied files. The 003 source still needs checksum reconciliation.
-- Phase 7 local bootstrap corrected unapplied 033 to use library_profile_settings,
-- the actual application table, instead of nonexistent library_profiles. Still pending.
-- See docs/main-branch-integration.md for the live ledger audit.
-- Apply reviewed files individually; do not renumber previously applied files.
--
-- The MySQL tree (database/mysql56-schema.sql, database/migrations/) was removed
-- on 2026-11-10. Last commit that has it: a767d8825d645658bbec38e31e194471ede46b5f.
-- Restore one file: git show a767d88:database/migrations/<file> > <file>
--
-- Connection note: free-tier direct db.* host is often IPv6-only. Use Session
-- pooler (port 5432) with user postgres.<project-ref> when on IPv4 networks.
--

-- Revision Phase 4: 022_revision_phase4_attendance.sql applied after owner choices 1A/2A/3A.
-- Printing-only visits exclude seats; Librarian configures each event; entry/automatic
-- checkout cutoff is 6:55 PM before 7 PM closing.
-- Revision Phase 5: 023/024 applied; separate in-library ledger retains physical
-- assignments after attendance checkout. These were the latest product files at the time.


## Main integration — 2026-10-11

The main branch was reconciled with the current revision permission model and phase workflows. Borrowing policy management uses the Librarian workspace; prior login sessions are invalidated when a new login succeeds. The former reference directory is preserved in Git history. Checksum-matched applied sources now live in this directory. See `docs/main-branch-integration.md`.


2026-11-14 payment publication: live ledger confirms 033 branding, 034 runner, 035 circulation RLS, 036 sign-in, 037 book register, 038 research optional details and 039 category record kind are applied. Applied sources 033/035/036 in this branch match their live checksums and are kept. Sources for externally applied catalog changes stay with their feature branches; none are guessed or reapplied here. Payment drafts were renumbered only: 040 foundation, 041 checkout confirmation, 042 counter/cancellation and 043 reconciliation. All four remain unapplied. Next available number is 044; the separate shared-rate-limit PR must also retire its conflicting 037 draft before integration.


## Hosted payment release - 2026-11-15

Applied `044_hosted_payment_preview.sql`: API-only durable practice ledger, RLS enabled, browser-role grants revoked, fenced leases. Latest live migration 044; next available 045. Applied 033-037 source checksums matched the live ledger. External applied 038/039 are preserved; unapplied payment gateway drafts 040-043 remain reserved and are not replayed. School bills/receipts are unchanged. See `docs/plans/2026-11-15-vercel-payment-release.md`.

-- 2026-11-15: 045_attendance_user_confirmation.sql applied individually with owner approval.
-- Private API-only attendance scan handoff; checksum, RLS and existing records verified.
-- Latest applied 045; next unused 046.
