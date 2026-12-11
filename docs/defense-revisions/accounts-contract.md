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
- Revisions 2–7: implementation in progress, focused checks passing (58 tests, API typecheck). Activation confirmation remains in progress; terms text is pending owner response.
- `revisionss-2.pdf` has not yet been found in the repository or Downloads; mission requirements and the owner's addendum are available. Searching other likely supplied locations remains pending.

## Change log

- 2026-12-11: Published initial contract, actual base, ownership, owner decisions, verification gates and proposed migration reservation.
- 2026-12-11: Added effective roster SQL, Admin-only summary counts, registration filters, academic options, required email and Faculty normalization. Focused PostgreSQL and unit suite: 58 passed. Full-suite default concurrency exhausted local resources; interrupted and will rerun with bounded concurrency.

## Integration contract — milestone 1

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

### Academic options and enrollment validation

`GET /api/v1/admin/{enrollment|faculty-enrollment}/academic-options` returns:

```json
{"programs":["Bachelor of Science in Information Technology","Bachelor of Science in Tourism Management","Bachelor of Science in Hospitality Management"],"strands":["STEM","ABM","HUMSS","General Academic","IT in Mobile App and Web Development","Computer and Communications Technology","Tourism Operations","Culinary Arts"],"yearLevels":["Grade 11","Grade 12","1st Year","2nd Year","3rd Year","4th Year"],"departments":[],"facultyIdPrefix":"OMC"}
```

- Student options reuse existing registration definitions; BSIT/BSTM/BSHM abbreviations remain accepted without rewriting stored program text. Existing registrar level recognition remains.
- Faculty departments come from existing maintained assignments. No authoritative closed department list exists; department validation retains required text/length checks rather than inventing a prohibited-values policy.
- Unsupported programs/levels require row correction; historical records are not rewritten or deleted. College programs require college years and strands require Grade 11/12, matching existing registration rules.
- Both roles require an existing-policy valid Ormoc school email. Preview flags row errors; corrections revalidate; final import reparses and rejects invalid remaining rows before writes. Manual late enrollment uses the same validation.
- No Sex requirement exists in current backend. Legacy Sex/Gender columns remain ignored; no database field is dropped or cleared.
- Faculty numeric text `00123` becomes `OMC00123`; `omc00123` becomes `OMC00123`; full legacy alphanumeric IDs remain accepted for compatibility. Repeated OMC prefixes, embedded whitespace, separators and unsupported characters fail. Spreadsheet numeric cells still require correction to text because lost leading zeroes cannot be recovered.
- Login/recovery first preserve exact IDs and support the numeric Faculty alias. Auto activation checks Student and Faculty roster candidates and rejects ambiguous matches. No existing IDs are rewritten.
