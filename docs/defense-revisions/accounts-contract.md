# Accounts backend defense revisions

- Owner: Codex 1, `revision/accounts-backend`
- Created / updated: 2026-12-11
- Status: built (backend implementation; approved-content and merged-flow readiness remain separate)
- Continuation 2026-12-11: owner authorized Revision 8 infrastructure without waiting for legal content. The implementation below supersedes the earlier infrastructure blocker; approved-content readiness remains separate.
- Actual common base: `b56651336b5f1e03837ceee49870722decae9b97` (`git cat-file -t`: commit; agrees with frontend handoff).
- Scope: backend revisions 2â€“8. No frontend, operations, production database, deployment, or main-branch changes.

## Confirmed owner decisions

- Revision 3: Admin-only derived in-app alert, automatically refreshed by reading current counts, links to the unregistered student roster. No email reminders or recurring jobs.
- Revision 7: `OMC` prefix without separator, numeric identifier, preserve leading zeroes; accept numeric text and complete identifiers, reject repeated prefixes and malformed values. Legacy alphanumeric Faculty IDs require compatibility for existing accounts.
- Revision 8: activate first; require approved terms acknowledgment before protected portal access. Confirmation email is informational. Reuse approved library terms; do not invent terms if unavailable.
- Revisions 9 / 12 belong to operations: seven calendar days including today in Manila; supplied fine example must yield PHP 36 before cap.

## Revision 8 infrastructure continuation â€” early integration contract

- Migration **097_account_terms_acknowledgment.sql**, unapplied. Operations retains 098. Three server-only tables: immutable approved content versions, singleton rollout policy, immutable versioned account acknowledgments with a server timestamp/content hash.
- Policy starts disabled with no terms content. No invented terms and no production enablement. Configuration is reviewed SQL using genuinely approved content/version; no new dependency or environment variable.
- First enablement snapshots all existing accounts as grandfathered. Only later Student/Faculty accounts require acknowledgment. Disabling/re-enabling preserves that original cohort; existing accounts are never assigned fabricated acceptance records.
- `GET /api/v1/auth/terms`: authenticated current terms and own acknowledgment/rollout status. Additive `terms`, `implementationReady`, `approvedContentReady`, `enforcementEnabled`, `acknowledgmentRequired`, `acknowledgedAt`, `exemptReason`.
- `POST /api/v1/auth/terms/accept` (also `/acknowledge`): authenticated Student/Faculty; cookie CSRF required. Body `{ "accepted": true, "terms_version": "<approved version>", "terms_content_hash": "<optional hash from GET>" }`. Exact version is required; published versions are immutable, so the hash may be omitted for Antigravity's current client. A supplied hash is checked. No caller-selected account. Retry preserves the first server timestamp. Changed version/hash returns `409 TERMS_VERSION_CHANGED`; unchecked acceptance `422 TERMS_ACCEPTANCE_REQUIRED`; unavailable content/schema `503 TERMS_NOT_CONFIGURED` / `TERMS_NOT_READY`. Response includes `accepted:true` only after persistence succeeds. Account activation does not itself sign the person in.
- Protected access returns `403 TERMS_ACKNOWLEDGMENT_REQUIRED` with the acknowledgment path when required. Authentication, exact terms endpoints, password change, session activity, logout and the authorized own-account confirmation-email retry remain accessible; existing authentication/CSRF/role checks still apply.
- `GET /api/v1/auth/me` adds `termsAcknowledgment` (own full status) and `mustAcceptTerms` (boolean; `null` if terms status cannot be read). Session recovery still returns successfully during a terms outage with `termsAcknowledgment:{unavailable:true}`; protected routes remain blocked. `GET /terms` includes `accepted` (real persisted receipt for the current version). Public activation metadata exposes approved terms/readiness without claiming the gate is enabled.
- **Antigravity integration action:** activation does not create an authenticated session. After activation, sign in using the existing verified login flow, fetch `/auth/me` or `/auth/terms`, then post acknowledgment with the session's CSRF token. The current pre-sign-in acknowledgment attempt must be moved after sign-in. No anonymous school-ID-based acknowledgment or retry is provided. A missing official terms response cannot be replaced with a fabricated notice or assumed acceptance.
- Existing activated accounts and installations without 097 keep access. An installed but invalid enabled policy fails closed for affected protected access; it never silently treats missing acknowledgment as accepted.
- Shared-file proposal for integration lead: only `modules/auth/jwt-auth.middleware.ts` adds the gate after account/session validation. No application entry point, operations module or shared permissions change.
- Revision 3 mapping confirmed in `docs/admin-librarian-account-consolidation.md` and `core/library-permissions.ts`: `accounts.manage` allows canonical Librarian (combined Admin) plus legacy Admin; excludes ordinary Staff/Student/Faculty. No unresolved source-level mapping; hosted identities have not been re-audited.
- Revision 4 review found **no separate maintained Faculty department vocabulary**: migration 060 stores per-account department assignments; catalog programs/research groups classify different things. Options therefore remain suggestions (`departmentOptionsSource:'existing_assignments'`, `departmentOptionsAuthoritative:false`). Enrollment now reuses `parseFacultyDepartment` validation, including rejection of control characters, without rejecting legitimate historical names or inventing a closed list. No unresolved source-level role mapping exists; a closed Faculty department vocabulary would require an owner-maintained source before whitelist enforcement.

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
- Existing registration/activation routes under `/api/v1/auth` retain OTP, password and eligibility checks. Exact acknowledgment and confirmation endpoints are published below.

Registration status is separate from account status. Deactivated/archived accounts must never become `not_registered`. Pending verification cannot be inferred from account inactivity; inspect registration challenges and consumed grants before finalizing semantics.

Academic options will reuse maintained definitions. School email must satisfy the existing `@ormoc.sti.edu.ph` / `@ormoc.sti.edu` policy for both roles. New enrollment does not collect Sex; historical values are preserved.

## Migration coordination

- Latest applied migration remains **096**. Account migration **097_account_terms_acknowledgment.sql** is written, reviewed and **unapplied**. Operations owns **098**; next unreserved number is **099**.
- The additive account migration starts disabled, contains no legal content and is independent of operations 098. Shared auth guard changes are described in the early contract above. No live migration is authorized by this handoff.

## Initial discovery history (superseded by final verification)

- Initial discovery complete; frontend contract read at `origin/revision/frontend`.
- Revisions 2â€“7: implementation in progress, focused checks passing (58 tests, API typecheck). Activation confirmation remains in progress; terms text is pending owner response.
- `revisionss-2.pdf` has not yet been found in the repository or Downloads; mission requirements and the owner's addendum are available. Searching other likely supplied locations remains pending.

## Change log

- 2026-12-11: Published initial contract, actual base, ownership, owner decisions, verification gates and proposed migration reservation.
- 2026-12-11: Added effective roster SQL, Admin-only summary counts, registration filters, academic options, required email and Faculty normalization. Focused PostgreSQL and unit suite: 58 passed. Full-suite default concurrency exhausted local resources; interrupted and will rerun with bounded concurrency.
- 2026-12-11: Published activation confirmation with authenticated retry, exact-ID-first Faculty recovery, identity-conflict detection and regression tests. Final focused suite: 146 passed. Combined security/correctness review has no outstanding findings. Preserved original source line endings in the aggregate branch diff.

## Integration contract â€” milestone 1

### Roster and summary

`GET /api/v1/admin/{enrollment|faculty-enrollment}/semesters/:id/roster` retains the existing envelope and adds:

```json
{"rows":[],"more":false,"page":1,"pageSize":50,"totalPages":0,"totalImported":0,"filteredTotal":0,"archived":false,"counts":{"totalImported":0,"filteredTotal":0,"unregistered":0,"registeredNotActivated":0,"activated":0,"inconsistent":0},"filterOptions":{"programs":[],"yearLevels":[],"departments":[]}}
```

- `totalImported`: unique effective identities after the last complete replacement plus later additions, selected semester and role only. Latest file size is unrelated.
- `filteredTotal`: all matches before the fixed 50-row page. Empty pages retain totals. Summary lifecycle counts and filter options refer to the entire effective roster, independent of filters.
- `registration_status=not_registered|registered_not_activated|activated`; omit for all. Invalid status: `422 ROSTER_FILTER_INVALID`.
- `account_status=Registered|Not registered|Active|Deactivated|Archived`; Registered retains account-linked meaning. `department` aliases Faculty `program`. Existing search, year and sort remain; ties include school ID.
- Each row includes `school_email`, `account_status`, `registration_status`, `enrollment_status`, and historical closure details.
- `activated` means an existing same-role account, including subsequently deactivated or archived accounts. `registered_not_activated` means an unexpired matching roster signup challenge or an existing legacy PendingEmail/PendingApproval request. It is an unfinished registration, not an inactive account. Expired OTP attempts alone do not prove registration.
- Cross-role ID or email ownership conflicts without a matching account yield `registration_status:null` and increment `counts.inconsistent`; they are never silently called unregistered.
- Overview `GET /api/v1/admin/{enrollment|faculty-enrollment}` adds `effective_roster_count` per semester. No `/semesters` list endpoint was introduced.
- `GET /api/v1/admin/users/summary` adds numeric `unregistered_students`, `registered_not_activated_students`, and `registration_semester_id`; no semester returns zero counts. Use current active semester, otherwise newest draft with a Student roster. Admin/Librarian (`accounts.manage`) only, private/no-store.
- `GET /api/v1/admin/users/directory?registration_status=...` supports the same lifecycle values. Pending/unregistered entries come from that semester's Student roster; existing accounts remain in the normal directory. Existing `status=Not registered` stays supported.
- Frontend should refresh summary on page load/refocus and after roster/activation changes; derive the in-app alert from the count and open the filtered roster. No notification job or email reminder was added.
- Effective roster results deliberately omit people removed by a later complete replacement. Their historical accounts, semester membership and closure records are preserved; they are not counted as currently imported identities.

### Academic options and enrollment validation

`GET /api/v1/admin/{enrollment|faculty-enrollment}/academic-options` returns:

```json
{"programs":["Bachelor of Science in Information Technology","Bachelor of Science in Tourism Management","Bachelor of Science in Hospitality Management"],"strands":["STEM","ABM","HUMSS","General Academic","IT in Mobile App and Web Development","Computer and Communications Technology","Tourism Operations","Culinary Arts"],"yearLevels":["Grade 11","Grade 12","1st Year","2nd Year","3rd Year","4th Year"],"departments":[],"facultyIdPrefix":"OMC"}
```

- Student options reuse existing registration definitions; BSIT/BSTM/BSHM abbreviations remain accepted without rewriting stored program text. Existing registrar level recognition remains.
- Faculty department suggestions come from existing assignments; the response adds `departmentOptionsSource:"existing_assignments"` and `departmentOptionsAuthoritative:false`. No authoritative closed department list exists; department validation retains required text/length checks rather than inventing a prohibited-values policy.
- Unsupported programs/levels require row correction; historical records are not rewritten or deleted. College programs require college years and strands require Grade 11/12, matching existing registration rules.
- Both roles require an existing-policy valid Ormoc school email. Preview flags row errors; corrections revalidate; final import reparses and rejects invalid remaining rows before writes. Manual late enrollment uses the same validation.
- No Sex requirement exists in current backend. Legacy Sex/Gender columns remain ignored; no database field is dropped or cleared.
- Faculty numeric text `00123` becomes `OMC00123`; `omc00123` becomes `OMC00123`; full legacy alphanumeric IDs remain accepted for compatibility. Repeated OMC prefixes, embedded whitespace, separators and unsupported characters fail. Spreadsheet numeric cells still require correction to text because lost leading zeroes cannot be recovered.
- Login/recovery first preserve exact IDs and support the numeric Faculty alias. Auto activation checks Student and Faculty roster candidates and rejects ambiguous matches. No existing IDs are rewritten.

### Activation confirmation â€” milestone 2

All three existing completion paths (`/account-activation/complete`, `/roster-registration/complete`, `/faculty-roster-registration/complete`) retain the verified challenge/grant/password body. Activation commits before the informational email call. The response adds:

```json
{"status":"Active","schoolId":"OMC00123","role":"Faculty","confirmationEmail":{"status":"accepted","message":"Your account is active. The email provider accepted the confirmation message; inbox delivery is not confirmed.","retryable":false}}
```

- `confirmationEmail.status`: `accepted`, `failed`, or `not_configured`. Accepted means provider acceptance only. No inbox-delivery claim.
- Failure does not roll back the created account or claim that email succeeded. `retryable:true` directs the person to sign in and retry, or contact the library.
- `POST /api/v1/auth/account-activation/resend-confirmation`: **authenticated Student/Faculty session required**, existing cookie CSRF required, three requests per account per 15 minutes. Body is not needed; only the authenticated account's saved school email is used. A caller-supplied school ID or address cannot select another recipient. Returns `{confirmationEmail}` in the existing envelope. This endpoint does not create accounts.
- Existing registration grants are still consumed. Replaying completion cannot create another account or resend confirmation; use the authenticated retry route.
- No confirmation email is sent by a test; test senders are injected.

### Revision 8 infrastructure ready; approved content and enablement separate

**IMPLEMENTED â€” INTEGRATION PENDING:** migration 097, immutable terms versions/acknowledgments, authenticated own-account endpoint, and protected-access enforcement are implemented. The gate is **disabled by default**. No official terms were invented, no migration applied, and no production policy enabled.

- Approved-content readiness remains false until genuine approved content/version is configured. This is separate from implementation readiness; absent content no longer blocks infrastructure work.
- `GET /api/v1/auth/account-activation` returns the actual `terms`, `implementationReady`, `approvedContentReady`, `enforcementEnabled`, and `termsApprovalRequired` from configuration.
- A complete installation with no selected approved content reports implementation ready, content not ready, enforcement off. An installation without 097 reports implementation not ready and keeps existing access.
- Existing activated accounts are grandfathered on **first enablement**, including accounts created after migration installation but before enablement. They are exempt, not falsely marked as accepted. Pausing/re-enabling never expands the exempt cohort. New content versions require a new receipt from the same post-rollout cohort.
- Version/hash mismatch is rejected and publishing cannot mutate an already approved version. Receipt retries preserve the first timestamp. No caller-supplied identity or acknowledgment timestamp is stored.
- Shared guard checks run after existing account/session validation; pending acknowledgment does not block exact auth/status/terms/password/logout/authorized-retry paths. Role and CSRF restrictions remain in place. An installed enabled policy with missing storage/content fails closed for protected access.
- Canonical Librarian/Admin and ordinary Staff accounts are outside the Student/Faculty terms cohort. Ordinary Staff still cannot access the unregistered Student alert.
- Antigravity must sign the activated person in before acknowledgment, consume `mustAcceptTerms` / `termsAcknowledgment`, fetch current terms and post `/terms/accept` with current version and CSRF. No anonymous school-ID acknowledgment is supported. Display content as plain text; no fabricated fallback terms or assumed acceptance.

## Implementation tracking and revision status

- [x] Publish agreed base and API contracts: `c2519a9`.
- [x] Implement effective roster counts, filters, summary and academic/email/Faculty validation: `29cbb60`.
- [x] Implement activation confirmation, secure retries, exact-ID precedence and conflict regression coverage: `fe5af2f`.
- [x] Verify owned modules with 146 passing tests, including real PostgreSQL SQL execution and HTTP authorization/filter tests.
- [x] Run combined security/correctness review and fix the identified identity-conflict case.
- [x] Verify API/web typechecks and builds; run full API suite and baseline comparison.
- [x] Finish full API coverage rerun at final source state: 1,315 total, 1,301 passed, the same 14 baseline failures.
- [x] Implement migration 097, versioned persistence, authenticated acknowledgment, protected gate and safe existing-account rollout.
- [ ] Obtain approved terms content/version, authorize/apply 097, integrate frontend, and separately enable the policy. These are approval/deployment readiness steps, not missing implementation.
- [ ] Integration lead verifies the merged frontend/account/operations flow. No hosted acceptance claim yet.

Revision status (backend evidence, separate from merged frontend acceptance):

- **2 â€” VERIFIED:** effective counts, combined filtering, page totals and options. Frontend integration pending.
- **3 â€” IMPLEMENTED â€” INTEGRATION PENDING:** current summary and filtered roster APIs verified. The visible automatically refreshed Admin alert belongs to the frontend branch. Canonical combined Admin role is Librarian; existing legacy Admin remains authorized. Staff, Student and Faculty are excluded by existing application mounts.
- **4 â€” VERIFIED:** Student academic choices/compatibility and options API; Faculty department options derive from existing maintained assignments, with existing required-text rules because there is no approved closed department vocabulary.
- **5 â€” VERIFIED:** required valid Ormoc school email in parser, manual form, corrections and final import; synthetic rejection tests confirm no roster writes on failure.
- **6 â€” VERIFIED:** backend already does not collect Sex; added regression checks with and without the historical column. No historical fields or constraints changed.
- **7 â€” VERIFIED:** one idempotent Faculty normalizer, import/form normalization, activation candidate resolution, exact-ID-first login and reset-link recovery. Full legacy alphanumeric IDs are retained; existing IDs are never rewritten.
- **8 â€” IMPLEMENTED â€” INTEGRATION PENDING:** acknowledgment infrastructure, versioned immutable receipts, protected-access enforcement and safe rollout implemented. Approved-content readiness is still **BLOCKED â€” POLICY DECISION**; policy remains disabled and migration unapplied.

## Previous milestone verification record

No tests used production student identities, real activation recipients, live migrations or hosted writes.

- `npm run typecheck -w @sti-library/api`: passed.
- `npm run build -w @sti-library/api`: passed.
- `npm run typecheck -w @sti-library/web`: passed on unchanged baseline frontend source.
- `npm run build -w @sti-library/web`: passed; existing Vite ineffective-dynamic-import warning remains.
- Focused auth/enrollment/users suite with `node --test --test-concurrency=2`: **146 passed, 0 failed**.
- Earlier focused coverage run: **140 passed, 0 failed**; roster query and confirmation retry service had 100% line coverage, parser 94.58%. The report also includes transitively imported unrelated modules, so its 38.98% overall line figure is not whole-application coverage.
- First completed full API run, same globs as `npm test -w @sti-library/api`, bounded to two workers: **1,302 total; 1,288 passed; 14 failed**.
- Final full API test + coverage run at completed source state: **1,315 total; 1,301 passed; 14 failed**, with an exact baseline failure-name match and no introduced failures. Command: `node --test --test-concurrency=2 --experimental-test-coverage --test-coverage-exclude="**/*.test.*" "src/**/*.test.ts" "src/**/*.test.js"` from `apps/api`. Overall line coverage **81.23%**, branch **75.74%**, function **73.10%**. Account validation, roster query and confirmation retry service: **100% line coverage**; enrollment parser **97.50%**. Coverage is measured despite the independently reproduced baseline failures; the full suite is not green.
- The exact same 14 failure names reproduce in an isolated `git archive` export of base `b566513` with the same installed dependencies: **50 selected baseline tests; 36 passed; 14 failed; introduced failure set empty**. Files: `src/core/phase2-3-circulation-timezone-pool.test.ts`, `src/modules/catalog/isbn-lookup.service.test.ts`, `src/modules/circulation/circulation.service.test.ts`, `src/modules/payments/receipt-delivery.service.pg.test.ts`, `src/modules/printing/printing-cash.rules.test.ts`, `src/modules/printing/printing.queue-scope.test.ts`. These files and their owned implementation areas were not changed.
- `npm test -w @sti-library/web`: **960 total; 935 passed; 25 failed across 17 files**. `git diff b566513 -- apps/web` is empty. The revised frontend branch is separate and must be checked by its owner/integration lead; this is not a claim that its merged UI passed.
- Combined read-only security/correctness review: no outstanding findings after fixes. No live database or frontend integration was tested by the reviewer.
- Whitespace check uses `git -c core.whitespace=cr-at-eol diff --check b566513` because existing source files contain CRLF. Applied migration bytes, frontend and operations-owned source remain unchanged.

## Integration instructions

1. Codex 2 assembles `revision/integration` from the agreed base and merges the three assigned branches. This account branch does not assemble integration or modify main.
2. Account endpoints, including terms infrastructure, are ready for frontend wiring. Keep the policy disabled until approved content, migration and matching authenticated frontend flow are verified. Confirmation email does not imply terms acceptance.
3. Account migration 097 is additive and starts disabled. Apply it individually only with separate owner authorization. Do not replay schema files. Operations 098 remains independently owned; its own contract defines its dependencies.
4. Verify roster totals over multiple pages; combine search/program/year/registration/account filters; verify Admin alert refresh after roster changes and completed signup; verify preview corrections and rejected final imports; exercise numeric/full Faculty IDs without changing Student identity.
5. Use test email infrastructure or injected senders for activation failure/retry checks. Retry currently requires the newly activated person to sign in first and uses their saved email. The backend reports provider acceptance, never guaranteed inbox delivery.
6. Do not enable the production terms gate until approved text/version is supplied and the implemented acknowledgment route and protected-access checks have been tested together with frontend. The missing `revisionss-2.pdf` and missing approved terms remain explicitly recorded, not replaced with invented policy text.

Previous milestone: implementation source `fe5af2f` and handoff publication `e7e0b06`. The continuation below adds the terms mechanism; all publications remain on `revision/accounts-backend`. Frontend inspection at the previous milestone was `a6e3aeff`; fetch current branch updates for integration. Operations contract confirms the same base and 098 reservation. No cross-branch merge, PR, production migration, deployment or main change was performed.

## Migration 097 configuration and safe rollout

This is a runbook, not authorization to run SQL on production. No content or enablement SQL was executed by this task. Migration 097 uses only `public` and has no dependency on operations 098.

1. Apply reviewed `097_account_terms_acknowledgment.sql` individually after owner authorization. The singleton starts `enabled=false`, `current_version=NULL`, with no fabricated acceptance or legal content.
2. Deploy/integrate the backend and authenticated terms frontend while disabled. Confirm `implementationReady:true`, `approvedContentReady:false`, `enforcementEnabled:false` until the owner supplies content.
3. Publish approved content via reviewed, parameterized SQL in a transaction. `$1` is the approved version, `$2` approved title, `$3` exact approved plain text, `$4` the active canonical Librarian/Admin approver account. The database calculates the digest; no browser-supplied digest or timestamp becomes the authoritative receipt.

```sql
BEGIN;
INSERT INTO public.account_terms_versions(version,title,content,approved_by_account_id,approved_at)
VALUES ($1,$2,$3,$4,clock_timestamp());
UPDATE public.account_terms_policy SET current_version=$1 WHERE policy_id=1;
COMMIT;
```

4. Check content readiness and version/hash through the API; verify the integrated sign-in/acknowledgment flow in an isolated environment. Publication alone does not enable enforcement.
5. On separate owner approval, enable with `UPDATE public.account_terms_policy SET enabled=true WHERE policy_id=1`. The trigger serializes with account creation and captures all existing account IDs as exempt on first enablement. Future Student/Faculty accounts require the current version. Accounts created during the disabled rollout are preserved.
6. Rollback enforcement with `UPDATE public.account_terms_policy SET enabled=false WHERE policy_id=1`. Retain approved versions, receipts and the initial rollout cutoff. Do not drop tables, alter accounts, delete receipts or rewrite a published version. A new legal text requires a new version. Re-enable retains the original cohort.

No new dependencies, environment variables, configuration service or background job. Required tracker/schema documentation edits identify 097 as written/unapplied, 098 as operations-owned, and 099 as next unreserved. Existing applied migration bytes are untouched.

### Continuation change log

- 2026-12-11: Owner explicitly authorized completing infrastructure independently of approved legal content. Early contract published in `99aa318`.
- 2026-12-11: Implemented default-off server policy, immutable versions/receipts, exact recovery exceptions, authenticated accept/acknowledge endpoints, safe grandfathering and existing department validator reuse. Separate security and database reviews completed. The recovery-endpoint finding was fixed and regression-tested; no outstanding database findings. Verification totals and final commit follow below.

- 2026-12-11: Fetched frontend `547bd470` and operations `caf23f4`; `origin/main` still resolves to commit `b56651336b5f1e03837ceee49870722decae9b97`. No merge performed. Frontend handoff still lists acknowledgment persistence as missing; this contract supersedes that backend blocker. Antigravity owns authenticated screen wiring and must handle unavailable session terms metadata without assuming acceptance.
- 2026-12-11: Final focused auth/enrollment/users suite: **152 passed, 0 failed** (both TypeScript and JavaScript tests). API typecheck/build passed. Review recovery finding fixed with observed failing-then-passing regression; both reviewers report no outstanding findings. Final full API evidence is recorded after completion below.


## Final continuation verification and Antigravity handoff

- Implementation commit: **99903b832869307210d12aca394b7f0381a5135e**, pushed to `revision/accounts-backend`. Early API publication: `99aa318`. Working tree clean after publication; no merge, deployment, live migration or real email was performed.
- Final focused auth/enrollment/users suite: **152 passed, 0 failed**. Command from repository root: `node --test --test-concurrency=2 "apps/api/src/modules/auth/*.test.ts" "apps/api/src/modules/auth/*.test.js" "apps/api/src/modules/enrollment/*.test.ts" "apps/api/src/modules/users/*.test.ts"`.
- Final full API tests plus coverage at that source commit: **1,321 total; 1,307 passed; 14 failed**. The exact failure-name set matches the previously reproduced base `b566513` failures; introduced failure set is empty. Full suite remains not green for those baseline reasons. Command from `apps/api`: `node --test --test-concurrency=2 --experimental-test-coverage --test-coverage-exclude="**/*.test.*" "src/**/*.test.ts" "src/**/*.test.js"`.
- Final coverage: overall lines **81.30%**, branches **75.76%**, functions **73.44%**. New `account-terms.ts` and `account-terms.routes.ts`: **100% line coverage**. API typecheck/build passed after the recovery fix. Web source is unchanged on this branch; previous web results above were not rerun for this backend continuation.
- Both read-only reviews report no outstanding findings. Database SQL, immutability, role restrictions, disabled rollout, version changes, CSRF, receipt retries, caller-identity tampering and recovery exceptions were exercised using synthetic isolated data. Live PostgreSQL lock scheduling and merged frontend behavior have not been tested.
- **Antigravity:** persistence/enforcement infrastructure is available now; only approved-content readiness remains blocked. Read the early contract and configuration runbook above. Sign in before `/auth/terms/accept`; honor `mustAcceptTerms:true`, handle `null` plus `{unavailable:true}` as unknown, and never treat unknown as acceptance. Preserve all normal recovery routes. Keep the gate disabled until matching frontend and approved content are verified.
- Migration **097 remains unapplied and disabled by default**, operations **098** unchanged. Enabling production enforcement requires separately approved official content/version and rollout authorization. No institutional terms were invented.
- Wiki handoff saved as `save-20261211-terms-infrastructure-handoff` through the reviewed WSL transaction; project/hot/log refreshed, index included unchanged. Repository contract remains authoritative for exact test totals and API details.
