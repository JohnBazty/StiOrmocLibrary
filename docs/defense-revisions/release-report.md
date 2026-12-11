# Defense revisions release report

**Created and updated** 2026-12-11 · **Status** `inprogress`

The integration branch combines the frontend, accounts backend, and operations backend changes for the defense revisions. Revision 8 remains **BLOCKED — POLICY DECISION**. The owner confirmed there is no approved Student and Faculty borrower agreement. The storage and portal gate are in place and tested using synthetic terms. The rollout defaults to disabled. Activation confirmation and authenticated retry work independently.

## Integrated checkpoints

| Source | Commit |
| --- | --- |
| Common `main` base | `b56651336b5f1e03837ceee49870722decae9b97` |
| Accounts backend | `876f31c26cfd309b27cd4d184f3471dff7f23d27` (`99903b8` terms implementation) |
| Operations backend | `c6dcb984ca47afb0e8799bc8c776b9d66efc28db` |
| Frontend | `547bd4706d901a03e901a0d20de523fde36816a8` (`3026c92` readiness correction) |
| Integrated code and handoffs | `8f8a7abaeb96c88986b77f3dc9894177285951ca` |

The integration branch was assembled in a separate local clone. The final accounts update conflicted in the migration tracker and schema documentation. Both migration records were kept. The acceptance reference on this laptop is `revisionss.pdf`, which contains all 13 defense revisions and the required ₱36 example. The mission brief names `revisionss-2.pdf`.

## Revision status

| # | Revision | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Library Users naming | VERIFIED | Frontend navigation and Library Users component checks cover the label and page. |
| 2 | Roster counts and filters | VERIFIED | Integrated Postgres and component tests cover effective roster totals and filter counts independently of pagination. |
| 3 | Unregistered student alert | VERIFIED | HTTP and component tests cover current roster counts, the role mapping, and the link to a filtered list. |
| 4 | Academic options | VERIFIED | Student inputs use API-provided options. Faculty department choices reuse available assignments and field validation. |
| 5 | Required Ormoc email | VERIFIED | Enrollment preview, corrections, final import, and individual additions validate school email. |
| 6 | Sex removed from enrollment | VERIFIED | Enrollment omits the field. Historical values are retained. |
| 7 | Faculty IDs | VERIFIED | Numeric IDs use `OMC` plus the original digits. Existing full IDs remain readable. |
| 8 | Activation, terms, and confirmation email | BLOCKED — POLICY DECISION | The disabled-by-default gate stores versioned acknowledgments and protects the portal in synthetic tests. Real use needs approved wording and rollout authorization. The informational retry is authenticated. |
| 9 | Seven-day pickup window | VERIFIED | Calendar and API tests cover Manila today through day six, closed dates, cutoff, and revalidation. |
| 10 | Reservation queue | VERIFIED | A real borrower request persisted and appeared in the waiting queue without an assigned copy. Additional Postgres tests cover legacy rows, pagination, and the separation from cart handovers. The frontend distinguishes retrieval failures from an empty queue. |
| 11 | Copy condition in borrower selection | VERIFIED | Catalog and allocation tests cover maintained condition labels, copy eligibility, and exact-copy retry behavior. |
| 12 | Cumulative overdue fines | VERIFIED | The prior calculation returned ₱10 for the defense case. The calculator and the Postgres return path now return ₱36. |
| 13 | Return preview and saved breakdown | VERIFIED | Desktop and mobile browser checks call the real desk service with a disposable Postgres fixture. Preview writes no fine and confirmation stores the ₱36 breakdown. |

## Admin-only registration alert and canonical role mapping

The account handoff identifies Librarian as the current combined library administrator role and preserves the existing Admin role. The integrated HTTP test allows Librarian and Admin access and returns `403` for Staff, Student, and Faculty. The frontend uses its account-management permission to display the registration alert.

## Roster totals and filters

The integrated Postgres test verifies effective and filtered counts separately. A 66-learner roster returns 50 rows on the first page and 16 on the second, with the same total and no duplicate identifiers. Combined program, year, and registration-status filters return the matching rows and count. Deactivated and archived accounts retain their registration history.

## Academic options

The server supplies the maintained Student choices and validates saved data. Faculty department choices come from maintained assignments and retain required-text compatibility because there is no owner-approved closed vocabulary.

## Terms acknowledgment and protected access

The owner confirmed there is no approved borrower agreement. The installed-but-unconfigured policy reports content pending and leaves rollout disabled. The disposable Postgres tests store an immutable, versioned acknowledgment against the signed-in account and keep its first server timestamp on retry. HTTP tests block pending borrowers on protected routes and preserve exact recovery routes. The merged login response now tells the browser when to open the terms screen. The browser posts the current version and content hash with CSRF protection from the authenticated page. Existing accounts are grandfathered at first enablement. No official content or real agreement was recorded.

## Authenticated confirmation email retry

An unauthenticated HTTP request returns `401`. The route requires an active Student or Faculty account and JWT CSRF protection. The service test uses an injected sender and confirms that it uses the authenticated account's saved email and returns a distinct retryable result when delivery is unconfigured. No live delivery was checked. Confirmation delivery and borrower terms acceptance serve separate purposes.

## Seven-day Manila pickup window

The old selector offered dates through semester end. The API now reports the inclusive Manila range and the eligible subset. Submission rechecks the date against the server clock, closures, cutoff, and active semester. Existing bookings and pickup deadlines retain their original rules.

## Reservation queue persistence and visibility

Some historical `approved` rows have no assigned copy and are still waiting. The waiting filter and status ordering now include them without changing their stored status. A disposable Postgres run submitted a real `createForAccount` request against an unavailable copy, read the saved `pending` row back, and found the same ID through the waiting queue. The cart handover queue remained empty. The frontend shows a retrieval error when the request fails.

## Cumulative ₱36 backend acceptance

The old calculator capped hourly charges at the daily rate and then used the daily amount on later dates. The replacement applies Manila opening intervals, rounds billable hourly time once per date, adds each eligible daily charge, and applies the overall cap to the combined amount. The test case records ₱22, ₱4, and ₱10, for a total of ₱36. Faculty exemptions and already finalized financial entries are preserved.

The server resolves timestamp boundaries explicitly in `Asia/Manila` and compares instants independently of the browser and database session timezone. [PostgreSQL date/time documentation](https://www.postgresql.org/docs/current/functions-datetime.html), [MDN DateTimeFormat documentation](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/formatToParts).

## Return preview and finalized financial breakdown

The old preview returned assignment details alone. The new preview runs in a read-only transaction and calculates from the server's proposed return time. Confirmation recalculates under the existing transaction locks and requires a fresh review when the charge changes. The transaction stores the timestamp, fine, immutable breakdown, and loan and inventory changes together. The disposable database test covers repeat confirmation, unchanged historical evidence after a policy change, and clearing a previous provisional fine after an on-time renewed loan returns.

The API checks the desk permission on both requests and locks the assignment when confirming the return. [PostgreSQL row-level locking](https://www.postgresql.org/docs/current/explicit-locking.html), [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

## Baseline-versus-integrated tests

- `npm run typecheck` passed on the integrated code.
- `npm run build` passed on the integrated code. Vite reported an existing large chunk and overlapping import warnings.
- `npm test` initially failed while multiple test runs exhausted Windows paging capacity. The final bounded comparison used the same installed packages and worker settings on the common base and integrated code. The root test script stops when the API suite returns a failure, so the final web suite was run separately.
- API comparison command from `apps/api`: `node --test --test-concurrency=2 --experimental-test-coverage --test-coverage-exclude=**/*.test.* "src/**/*.test.ts" "src/**/*.test.js"`.
- The API comparison went from 1,283 passed and 15 failed on the base to 1,324 passed and 14 failed on the integrated source. All 14 remaining failures match base failures by file and test name. The only base-only failure is `roster-activation.test.ts` › “enrollment-parser accepts Faculty Department / Dept column headers.” Final API coverage was 81.47% line, 76.12% branch, and 73.50% function.
- Web comparison command from the workspace root: `npm test -w @sti-library/web -- --maxWorkers=2 --reporter=json --outputFile=<report>`.
- The web comparison went from 936 passed and 24 failed on the base to 956 passed and 22 failed on the final integrated source. All 22 remaining failures have the same file and test name as a failure on the base. Two `LateEnrollment.test.tsx` failures no longer reproduce: “keeps the selected file after a review failure and invalidates review after date edits” and “requires registrar confirmation after review and refreshes after a successful manual addition.”
- `npm run test:coverage -w @sti-library/web -- --maxWorkers=2` completed the web tests with the same 956 passing and 22 failing results. The command exited with status 1 and did not print aggregate coverage percentages.
- Focused operations evidence includes 143 reservation and cart tests, 20 copy catalog and inventory tests, and 89 circulation, fine, and inventory tests. These focused commands overlap.
- The selected merged API acceptance check passed all 49 tests for administrative role permissions, roster counts and filters, confirmation retry, scheduling, queue behavior, and return fine calculation and storage.
- On the final source, 21 focused API tests passed for terms storage and enforcement, sign-in, authenticated retry, administrative access, roster counts, and the return flow. The relevant frontend run passed 128 tests. The final operations checkpoint passed 232 focused tests.
- Browser fixture: one desktop preview closed without a write, followed by a mobile preview and confirmed ₱36 return. No JavaScript exception or failed local HTTP response occurred. Two console messages came from Google Fonts requests deliberately blocked by the offline fixture. The fixture uses a synthetic authenticated staff identity. Production authentication and delivery were outside the browser run.

## Production deployment checklist

1. Use the integration candidate and exact code commit recorded above. Record any later release change and rerun the checks for it.
2. Obtain approved borrower terms and complete the Revision 8 gate before claiming the complete 13-revision release. Resolve or explicitly accept remaining baseline verification failures.
3. Back up the live database and verify the applied sequence. `096_category_compartments.sql` is the last recorded applied migration. After separate live authorization, apply `097_account_terms_acknowledgment.sql` followed by `098_return_fine_breakdown.sql`. Both were executed in that order on a disposable database. The fixture retained the existing account and return, created no acknowledgment, and left the terms rollout disabled.
4. Deploy the compatible API and frontend together. Neither migration requires a new environment setting. Verify the existing activation delivery configuration and provider state separately. Obtain and review official content and enable the terms rollout only after authorization. The [accounts contract](accounts-contract.md) documents the separate publication and enablement steps.
5. Verify authenticated admin and borrower routes, approved terms enforcement once available, the reservation queue and pickup date range, and read-only preview through saved return detail. Use an approved test recipient if delivery is checked.
6. If a rollback is needed, redeploy the previous compatible application. Operators can disable the terms policy with a separately approved change while retaining its content, receipts, and grandfathering cutoff. Keep the additive breakdown column and recorded financial history.

The existing Fine Rules and Student Clearance screens still contain old hourly or daily wording. The operations contract supplies the calculation details and updated policy description for the frontend owner. The known limitation is presentation of the older policy language in those surrounding screens.

## Change log

- 2026-12-11. Integrated the three initial completed checkpoints. Recorded the owner's terms decision, the disposable Postgres acceptance case, and the deployment sequence.
- 2026-12-11. Merged the final accounts, operations, and frontend checkpoints. Reconciled the shared migration documentation and connected sign-in and terms acknowledgment. Tested migrations 097 and 098 in order on disposable Postgres.
