# Accounts backend defense revisions

- Owner: Codex 1, `revision/accounts-backend`
- Created / updated: 2026-12-11
- Status: inprogress
- Actual common base: `b56651336b5f1e03837ceee49870722decae9b97` (`git cat-file -t`: commit; agrees with frontend handoff).
- Scope: backend revisions 2–8. No frontend, operations, production database, deployment, or main-branch changes.

## Confirmed owner decisions

- Revision 3: Admin-only derived in-app alert, automatically refreshed by reading current counts, links to the unregistered student roster. No email reminders or recurring jobs.
- Revision 7: `OMC` prefix without separator, numeric identifier, preserve leading zeroes; accept numeric text and complete identifiers, reject repeated prefixes and malformed values. Legacy alphanumeric Faculty IDs require compatibility for existing accounts.
- Revision 8: activate first; require approved terms acknowledgment before protected portal access. Confirmation email is informational. Reuse approved library terms; do not invent terms if unavailable.
- Revisions 9 / 12 belong to operations: seven calendar days including today in Manila; supplied fine example must yield PHP 36 before cap.

## Plan and finishing criteria

1. Publish this contract and coordinate base / migration numbers.
2. Test and implement effective roster counts, combined filters, registration lifecycle and Admin alert.
3. Test and implement maintained academic options, required Ormoc email, optional historical Sex column, canonical Faculty IDs across account entry points.
4. Inspect approved terms and delivery infrastructure; implement activation acknowledgment and truthful confirmation outcomes without weakening verification.
5. Run focused tests, API suite, typecheck, build, combined security/correctness review; publish verified milestones and integration instructions.

Done means each revision has executed tests and a documented frontend contract, or a specific policy/integration limitation. No production migrations or real email tests.

## Existing APIs and intended additive contract

All administrative routes require `accounts.manage`; existing `{ success: true, data }` envelope remains.

- Student `/api/v1/admin/enrollment`; Faculty `/api/v1/admin/faculty-enrollment`.
- Overview is `GET /` on each router (not `/semesters`). Semester objects currently include `latest_roster.student_count`, representing one file only. Add effective deduplicated semester/role count.
- `GET /semesters/:id/roster`: existing `{rows,more,page,archived}` and `page,q,program,year_level,account_status,sort`; add `registration_status`, Faculty `department` alias, totals before pagination, registration counts and filter options. All is omitted/empty query value.
- `POST /semesters/:id/roster/preview` and `/roster`: multipart roster, independently parsed and checked at final confirmation. Invalid rows fail with `422 ROSTER_ROWS_INVALID` and row context.
- `POST /semesters/:id/late-enrollment/review` and `/late-enrollment`: existing review-token flow; form `{schoolId,firstName,lastName,program,yearLevel,email,sourceDate}`, save also needs `confirmed` and `reviewToken`.
- Existing registration/activation routes under `/api/v1/auth` retain OTP, password and eligibility checks. Exact acknowledgment and confirmation endpoints will be published after source review.

Registration status is separate from account status. Deactivated/archived accounts must never become `not_registered`. Pending verification cannot be inferred from account inactivity; inspect registration challenges and consumed grants before finalizing semantics.

Academic options will reuse maintained definitions. School email must satisfy the existing `@ormoc.sti.edu.ph` / `@ormoc.sti.edu` policy for both roles. New enrollment does not collect Sex; historical values are preserved.

## Migration coordination

- Current directory ends at `096_category_compartments.sql`; tracker says applied 096, next 097 (older header/wiki numbers are stale).
- Accounts reserves **097** if an additive acknowledgment migration is needed. Operations should use **098+**. No final migration file created yet; integration lead must confirm reservation before final numbering.
- Shared middleware changes, if needed to enforce terms, will be described here for operations/integration review.

## Progress and evidence

- Initial discovery complete; frontend contract read at `origin/revision/frontend`.
- Revisions 2–8: IMPLEMENTED — INTEGRATION PENDING is not yet earned; implementation is in progress.
- No behavior changes or test claims in this initial contract.
- `revisionss-2.pdf` has not yet been found in the repository or Downloads; mission requirements and the owner's addendum are available. Searching other likely supplied locations remains pending.

## Change log

- 2026-12-11: Published initial contract, actual base, ownership, owner decisions, verification gates and proposed migration reservation.
