---
date: 2026-11-20T01:55:14.414Z
project: StiOrmocLibrary-hosted
session: 50e45ac5
schema_version: 1
next_steps_count: 5
has_blockers: true
keywords: violation rules, fines, violation categories, library setup, conduct, paper log, violation settings, migration 076
headline: Goal: STI Ormoc library fines — violation rules maintenance (branch feat/violation-categories-maintenance, pushed to ori
---

# Session Handoff Snapshot
> **Generated:** 11/20/2026, 9:55:14 AM

## 🎯 High-Level Objective
* **Goal:** Goal: STI Ormoc library fines — violation rules maintenance (branch feat/violation-categories-maintenance, pushed to origin/main at 449aca2). Core intent: automate warnings and fines from saved history, let library admins adjust rules in Library setup without code changes, keep money server-authoritative.

## 📌 Current State & Next Steps
* **Status:** Done: categories table + Library setup Violation rules tab; automatic progression 1st warning, 2nd warning, fine on 3rd from saved history; server-set fine amount; delete unused category, retire used; highest-fine setting (violation_settings, 076); paper-log back-fill; fines filter by category; reviews fixed. Migrations 074, 075, 076 applied to live Supabase, verified read-only. Tests: 65 API fines, 73 web fines pass; typecheck and build pass. Remaining: browser visual check, confirm placeholder amounts with Ethan, check Vercel auto-deploy, unrelated failing tests.</currentStatus>
<parameter name="keyDecisions">["Decision: progression automatic from saved history (1st warning, 2nd warning, fine on 3rd) — Reason: staff should not guess history; prior panel removed.", "Decision: fine amount server-set from violation_categories, display-only on form — Reason: client must not influence money.", "Decision: highest fine is violation_settings row (076, default 9999.99, DB ceiling 999999.99) — Reason: library can raise limit without code change; DB ceiling is safety net.", "Decision: delete only unused categories; used ones retire — Reason: conduct history is append-only and needs its label.", "Decision: paper-log entries only before first system record, never at fine step — Reason: prevent back-dating to dodge a fine (security review finding).", "Decision: branch stacked on feat/stocktake-webcam-scan — Reason: current Fines UI existed only there.", "Decision: pushed to main by direct override of project rule at user request — Reason: user instruction; rules say get Ethan's go-ahead."]
* **Blocker:** ["Browser pane session logged out; cannot sign in for visual check (user must sign in).", "Unrelated test failures in circulation, reservations, printing, shelves, inventory (PGlite OOM and dialog tests) — not in changed files."]
* **Next Action:** Visual check Library setup → Violation rules and Fines → Violations in browser (sign in first), desktop and mobile.

### Remaining Queue
- [ ] Confirm placeholder fine PHP 10.00 and 2 warnings per category with Ethan (Violation rules table).
- [ ] Check whether Vercel auto-deployed main after push 449aca2; if yes, verify live Violations page.
- [ ] Fix unrelated failing tests in circulation, reservations, printing, shelves, inventory.
- [ ] Next unused migration: 077.

## 🛠️ Modified Files Delta
* database/supabase/074_violation_categories.sql: new table, FKs, paper-log source column.
* database/supabase/075_violation_fine_four_digits.sql: fine check 9999.99 (superseded by 076 ceiling).
* database/supabase/076_violation_fine_limit_setting.sql: violation_settings table, widened category ceiling to 999999.99.
* apps/api/src/modules/fines/violation-categories.{validation,service,routes,test}.ts: CRUD, delete, settings GET/PUT, stale checks, limit validation.
* apps/api/src/modules/fines/conduct.service.ts + conduct-policy.ts: server-set amount, progression, paper-log rules, FOR NO KEY UPDATE lock.
* apps/api/src/modules/fines/fines.service.ts + fines.validation.ts: data-driven category/type filter, filter-options.
* apps/web/src/features/fines/ViolationRulesPanel.tsx: rules table, add/edit/delete, Change limit dialog.
* apps/web/src/features/fines/ViolationsRecords.tsx + ViolationRecordForm.tsx + ViolationProgress.tsx + ViolationRecordDrawer.tsx: progress strip, read-only amount, drawer.
* apps/web/src/features/fines/violation-categories-api.ts: client for categories and settings.
* apps/web/src/features/fines/AdminFinesPage.tsx: tabs cleanup, grouped filter.
* apps/api/src/core/schema-readiness.ts: violation_categories and violation_settings checks.
* .cursor/agent-protocol.md, README.MD, database/supabase/README.md, docs/schema-context.md: tracker now 076 applied, next 077.
* docs/plans/2026-11-20-violation-categories-maintenance.md: plan status built with visual check skipped, change log.

## 🚫 Failed Approaches (DO NOT RETRY)
* Approach: removing history panel by asking warnings used → Result: staff entered guesses, accepted 'd' as reason → Lesson: system records are the only history; paper-log entries for back-fill.
* Approach: paper-log at fine step saved as Final warning → Result: security review flagged as client-controlled money bypass → Lesson: reject at fine step with 409.
* Approach: sed -i on docs stripped CRLF → Result: churn across files → Lesson: check line endings with git ls-files --eol and normalize per file.
* Approach: root npm run dev → Result: tools/dev-local.mjs missing → Lesson: run dev:api:stable and dev:web separately.

## 🔑 Crucial Context & Implicit Rules
* Stack: Express + TypeScript API on Supabase Postgres (pg, parameterized only); React + Vite + Tailwind web; tests node --test (api) and Vitest (web).
* Migrations: database/supabase/NNN_name.sql, applied via apps/api npm run db:supabase -- <file>; never edit applied files; next unused number tracked in .cursor/agent-protocol.md.
* Branches: feat/<slug> from main; never commit to main directly; no push, merge, deploy or live migration without Ethan's go-ahead.
* No destructive file commands (git clean, reset --hard, rm -r, worktree); commit with git commit -F file.
* Commit trailer: Co-Authored-By line required.
* Money: PHP, fines server-authoritative; Asia/Manila timezone for campus dates.
* Env: apps/api/.env holds DATABASE_URL (live Supabase, read-only checks use BEGIN READ ONLY).
* Local dev: run npm run dev:api:stable and npm run dev:web (root dev script broken, tools/dev-local.mjs missing).

## 🙋 User Contribution (human-authored)
User specified: fine should auto-fill and show amount to pay, not be typed; progression 1st warning / 2nd warning / fine on 3rd; remove the first-record history panel; delete button for categories; highest-fine limit adjustable (10k case); skip visual/agents-md checks in Library setup; approved plan build; approved applying migrations 074, 075, 076 to live; requested push to main and explicitly overrode project rule.

## 🙋 User Decisions (made by the human)
- **Fine amount is display-only (from setup), not typed on form**
  - Reason: User said it should show how much they should pay, not be an input
  - Rejected: Editable amount field with auto-fill
- **Progression: 1st warning, 2nd warning, fine on 3rd offense**
  - Reason: User rule for library policy
  - Rejected: 3 warnings then fine on 4th (original code)
- **Highest fine adjustable in Library setup**
  - Reason: Library may want 10k violation
  - Rejected: Fixed 4-digit cap in code
- **Push branch to main by overriding project rules**
  - Reason: User instruction
  - Rejected: Feature branch PR for Ethan review

## Summary
Violation rules built + reviewed + migrations 074/075/076 applied live. Pushed branch to origin/main (fast-forward, 51 commits incl. stocktake stack). Visual check not done. Stop hook asked for handoff.

---
*A short hint surfaces on session start; full context loads only if your next prompt matches a keyword above, or via manual `/handoff-resume`. The same record is available as a sibling `.json` file for external tools.*