# Auto-Detect Student or Faculty Role on Account Activation

## Why

Right now, the **Account Activation** modal and page ([RegistrationPage.tsx](../../apps/web/src/features/auth/RegistrationPage.tsx)) force students and faculty to manually open an **Account type** dropdown (`Student` / `Faculty`) before typing their ID.

Ethan wants a simpler, non-technical experience: remove the role selector completely so the user only enters their **User ID**, and the system automatically determines whether they are **Student** or **Faculty** from the active semester rosters.

| Field | Value |
| --- | --- |
| **Date created** | 2026-12-09 |
| **Date last updated** | 2026-12-09 |
| **Status** | `built` |
| **Database migration needed** | None (`enrollment_signup_challenges` already has `roster_role`, and both rosters share `activeEnrollmentSemester`) |
| **Target branch** | `feat/auto-detect-activation-role` (once approved) |

---

## UX & QA Critique (`sti-ux-qa-critic` + `sti-vaadin-design-system`)

### Page Audit: `Account Activation` (`RegistrationPage.tsx` + `RosterRegistrationForm.tsx`)
- **Primary user job:** Activate a roster-based Student or Faculty library account using only a User ID, email verification code, and password.
- **Verdict:** Needs Cleanup
- **Findings (by Gate & Severity):**
  - `[P1 / Gate 2 — Anti-Noise]` The **Account type** `<select>` dropdown adds an unnecessary manual step even though the backend already knows which roster each ID belongs to. **Fix:** Remove the dropdown and let the server resolve `Student` vs. `Faculty` automatically from the active rosters.
  - `[P1 / Gate 5 — Vibe UX Writing]` The input label says `Student ID` (changing only if the user picks `Faculty`), and the footer explains internal mechanics (`"activated from separate semester rosters"`). **Fix:** Use a single neutral label **`User ID`** with plain-language helper text (*"Enter your Student or Faculty ID from the school roster. We'll detect your account type automatically and send a code to your school email."*) and a clearer footer (*"Staff accounts are set up by the library. Student and Faculty roles are detected automatically from the active school roster."*).
  - `[P2 / Gate 3 — Zero Dead-End Validation]` Keep live inline validation on **User ID** (`3–50` valid characters) before enabling **Send email code**, and handle the rare collision case where the same ID appears on both Student and Faculty rosters cleanly instead of guessing silently.
  - `[P2 / Gate 4 — Next-Step Guidance]` When an account already exists (`409 ACCOUNT_ALREADY_EXISTS`), pair the error message with a direct recovery path back to **Sign In**.
- **Keep intact (Business Rules & Privacy):**
  - Active semester lifecycle lock (`lockEnrollment` / `activeEnrollmentSemester`) and `ENROLLMENT_ROSTER_ENABLED` gate.
  - 6-digit school email OTP verification (`10 min` TTL, 1-minute resend cooldown, max 5 attempts, `12/15min` code rate limit).
  - Automatic `faculty_department_assignments` creation when the resolved role is `Faculty`.
  - RA 10173 privacy: never expose full name, email address, or roster details before OTP verification.
  - Existing `/api/v1/auth/roster-registration/*` and `/api/v1/auth/faculty-roster-registration/*` routes remain intact so no existing tests or callers break.

---

## How It Will Work

### End-to-End Flow

```text
[User opens "Activate account" (popup or /register)]
  • Single check: GET /api/v1/auth/account-activation (checks enabled + active semester open)
  • No Account type dropdown — only one "User ID" input + "Send email code" button
          │
          ▼
[POST /api/v1/auth/account-activation/begin { school_id }]
  1. Normalize & validate User ID (^[A-Z0-9][A-Z0-9._-]{2,49}$)
  2. Lock enrollment lifecycle & load active semester
  3. Look up school_id in BOTH active rosters:
       • Student match: rosterStudent(q, semester_id, school_id, 'Student')
       • Faculty match: rosterStudent(q, semester_id, school_id, 'Faculty')
  4. Resolve role:
       • Student only → resolvedRole = 'Student'
       • Faculty only → resolvedRole = 'Faculty'
       • Neither      → 422 ROSTER_NOT_FOUND ("This User ID is not on the active Student or Faculty roster. Contact the library or registrar.")
       • Both         → 409 ROSTER_ROLE_AMBIGUOUS (never guess silently; see edge-case handling below)
  5. Verify school_email exists & no account already exists for school_id/email
  6. Save enrollment_signup_challenges with roster_role = resolvedRole, send 6-digit email OTP
  7. Return { challengeId } (no PII leaked before verification)
          │
          ▼
[POST /api/v1/auth/account-activation/verify { challenge_id, code }]
  • Locks challenge row, reads row.roster_role directly from DB, verifies code, returns { grant }
          │
          ▼
[POST /api/v1/auth/account-activation/complete { challenge_id, grant, password, confirm_password }]
  • Reads row.roster_role from DB, creates Active Student or Faculty account via createActiveAccount(),
    links semester member, creates faculty_department_assignments if Faculty, deletes challenge
  • Redirects user to Sign In with schoolId prefilled and success banner
```

### Edge-Case & Safety Rules

1. **Duplicate ID on both Student & Faculty rosters (`409 ROSTER_ROLE_AMBIGUOUS`):**
   - If the same ID is accidentally uploaded to both active rosters, the backend refuses to guess and returns `409 ROSTER_ROLE_AMBIGUOUS` with a clear message telling the user to contact the library or choose their role if disambiguation is allowed.
   - **Recommended:** Fail closed and ask the user to contact the library (keeps the UI 100% free of any role dropdown and prevents wrong-role activation).
2. **No schema migration required:**
   - `enrollment_signup_challenges` already stores `roster_role`, and `enrollment_semesters` is shared across Student and Faculty.
3. **Zero impact on existing features:**
   - Existing `rosterRegistration` (`/api/v1/auth/roster-registration/*`), `facultyRosterRegistration` (`/api/v1/auth/faculty-roster-registration/*`), Sign In, Password Recovery, and Enrollment management remain untouched.

---

## Planned File Changes (Not Implemented Yet)

### Backend (`apps/api`)
1. **`apps/api/src/modules/enrollment/roster-registration.service.ts`:**
   - Add `createAutoRosterRegistration(database, sendCode, enabled)` (and export `autoRosterRegistration`) that checks both `'Student'` and `'Faculty'` rosters during `begin()`, persists the resolved `roster_role` on `enrollment_signup_challenges`, and uses `row.roster_role` in `current()`, `verify()`, and `complete()`.
2. **`apps/api/src/modules/auth/jwt-auth.routes.ts`:**
   - Mount additive endpoints under `/api/v1/auth/account-activation`:
     - `GET /account-activation` (`{ enabled, open }`)
     - `POST /account-activation/begin` (with `rosterCodeLimiter`)
     - `POST /account-activation/verify` (with `rosterStepLimiter`)
     - `POST /account-activation/complete` (with `rosterStepLimiter`)
3. **Tests (`apps/api/src/modules/enrollment/roster-activation.test.ts` or new `auto-roster-activation.test.ts`):**
   - Auto-detects Student ID → creates `Student` account.
   - Auto-detects Faculty ID → creates `Faculty` account + `faculty_department_assignments`.
   - Unknown ID → `422 ROSTER_NOT_FOUND`.
   - ID present in both rosters → `409 ROSTER_ROLE_AMBIGUOUS` (does not guess).
   - Existing account → `409 ACCOUNT_ALREADY_EXISTS`.

### Frontend (`apps/web`)
1. **`apps/web/src/features/auth/auth-api.ts`:**
   - Add `accountActivationRequest<T>(step, body?, signal?)` calling `/api/v1/auth/account-activation${step}` (keeping `rosterRegistrationRequest` untouched).
2. **`apps/web/src/features/auth/RegistrationPage.tsx`:**
   - Remove the `Account type` dropdown and `role` state.
   - Check `GET /api/v1/auth/account-activation` once on load.
   - Update footer copy to explain automatic Student/Faculty role detection.
3. **`apps/web/src/features/auth/RosterRegistrationForm.tsx`:**
   - Use `accountActivationRequest` when `role` is not explicitly forced.
   - Change field label to **`User ID`** with plain-language helper text and inline validation.
   - Keep OTP auto-verify, resend cooldown, password confirmation, and Start over intact.
4. **Tests (`apps/web/src/features/auth/AuthenticationPages.test.tsx` / `PublicAuthLayout.test.tsx`):**
   - Verify no **Account type** dropdown is rendered.
   - Verify entering a User ID calls `/api/v1/auth/account-activation/begin` → `/verify` → `/complete` cleanly.

---

## Implementation Tracking

- [x] Ethan reviews and approves this plan.
- [x] Add `createAutoRosterRegistration` + `/api/v1/auth/account-activation/*` routes + API tests.
- [x] Update `RegistrationPage.tsx`, `RosterRegistrationForm.tsx`, and `auth-api.ts` + Vitest tests.
- [x] Run `npm test` (auth & enrollment suites), `npm run typecheck`, and `npm run build`.

---

## Change Log

| Date | Change |
| --- | --- |
| 2026-12-09 | Drafted plan (`Status: planned`, no code changes) using `sti-ux-qa-critic` and `sti-vaadin-design-system` to remove the Account type dropdown and auto-detect Student vs. Faculty from the active rosters upon entering a User ID. |
| 2026-12-09 | Implemented backend auto-role detection (`/api/v1/auth/account-activation/*`) and removed the Account type dropdown from Account Activation (`Status: built`). All auth/enrollment tests, typecheck, and build passed locally. |
