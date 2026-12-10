# Required form fields and validation audit

## Why

Show users which fields they must complete before they try to continue. Record the validation and wording problems that can cause avoidable errors, including small ones.

- **Date created** 2026-12-10
- **Date last updated** 2026-12-10
- **Status** `built`

## How

Inventory routed web screens, embedded forms, and dialogs. Compare labels and submission conditions to the current API rules and the product references. Use the existing form styles and a shared visual asterisk with accessible required state. For choices that apply only in a specific mode, display the marker when that mode is active. The audit records concrete findings and fixes by workflow.

## Implementation tracking

- [x] Inventory form controls, including controls outside HTML forms.
- [x] Add consistent markers and accessible required states.
- [x] Record validation and misleading wording findings.
- [x] Run automated checks and inspect local screens.

## Coverage

The source scan examined 710 candidate JSX controls across 150 files, including 66 files with HTML forms. Candidates included custom fields, filters, preview controls, and duplicate render paths. The audit checked who uses each workflow, which inputs drive a save or action, when the UI rejects an entry, how it explains a rejection, and whether users can recover without re-entering their draft. It covered signed-out and borrower screens, the staff counter, librarian management, and maintenance. Source inspection covered all areas listed here. Runtime coverage is documented below.

The neutral asterisk sits beside each required label or group heading. Controls with their own validation use an accessible required state, and grouped choices use one marker for the choice. A print request needs a document and a photocopy request needs the number of originals. A damage assessment needs a note when the condition is Damaged. In settings that allow a blank value, such as waitlist expiry, the control stays optional.

Product references were the web workflows in [Final Draft](../source/Final-Draft.pdf), the [Administrative System Flow](../source/Admin-System-Flow.pdf), and the current [schema context](../schema-context.md). Current rules determine what the app requires today, including roster activation, record-only payments, and manual proof review.

## Validation and UX audit

**High** means a wrong record, wrong financial expectation, or blocked workflow is possible. **Medium** means a repeatable extra step, unclear rejection, or inaccessible feedback. **Polish** covers smaller actions and wording that still affect understanding. Findings below remain open unless marked fixed.

### Sign-in, activation, and account management

| Priority | Finding | What the user needs |
| --- | --- | --- |
| Fixed | The book sign-in prompt told new borrowers to wait for account approval. Roster activation moves directly to sign-in after email verification and password creation. [Login](../../apps/web/src/features/auth/LoginPage.tsx) · [Activation](../../apps/web/src/features/auth/RosterRegistrationForm.tsx) | The prompt now describes the actual steps. |
| Medium | Public sign-in shows field errors after submit, but its validation branch does not focus the first invalid field. The password field can still be the last place the user was typing. [Login](../../apps/web/src/features/auth/LoginPage.tsx) | Focus the field that needs correction after a blocked attempt. |
| Medium | In the browser's accessibility tree, the nested password visibility button and inline errors become part of the login inputs' accessible names. [Login](../../apps/web/src/features/auth/LoginPage.tsx) | Give each control a dedicated label, and announce the error as a separate description. |
| Medium | Password change combines a too-short password and a mismatch into one message above the form. Confirmation has no linked field feedback. [Change password](../../apps/web/src/features/auth/ChangePasswordPage.tsx) | Explain the minimum beside the new password and show a mismatch beside confirmation. |
| Medium | Staff account creation shows a form-level service error. A duplicate ID or an invalid school email leaves the user to infer which value needs changing. [Staff account form](../../apps/web/src/features/users/StaffAccountForm.tsx) | Route known errors to their fields and link the correction text. |
| Medium | The sign-in access panel disables its generic Confirm button until three non-space characters are entered. The audit reason label does not disclose that rule. [Sign-in access](../../apps/web/src/features/users/SignInAccessPanel.tsx) | Name the exact action and show the reason requirement before the button. |
| Polish | The standalone public sign-in shows a password eye and a separate Show password checkbox for the same action. [Login](../../apps/web/src/features/auth/LoginPage.tsx) | Keep one keyboard-accessible toggle. |
| Polish | At 390 px, the personnel ID placeholder clips before the end of “Microsoft email.” The label remains visible. [Personnel login](../../apps/web/src/features/auth/AdminLoginPage.tsx) | Use a short example or put the email hint below the field. |

### Enrollment and uploads

| Priority | Finding | What the user needs |
| --- | --- | --- |
| Medium | Late enrollment uses red status text for a screen-level live hint when an ID is edited or an email is invalid. The input itself does not receive the associated error text or invalid state. [Late enrollment](../../apps/web/src/features/users/LateEnrollment.tsx) | Connect format corrections to the input and distinguish a normalization hint from an invalid value. |
| Medium | Faculty department changes are blocked by any previous error. The edit handler clears the success notice, but it leaves the error in place, which can keep Review disabled even after staff correct the draft. [Faculty department](../../apps/web/src/features/users/FacultyDepartment.tsx) | Let staff edit and retry, with the current assignment still visible. |
| Medium | The book-detail finder allows Read my list before a file is selected. Its handler returns silently in that state. [Book details finder](../../apps/web/src/features/catalog/FindBookDetailsPage.tsx) | Show that a list is needed and direct the user to the file control. |
| Polish | The current and late roster flows use different date labels. A registrar confirmation date and a roster source date deserve separate explanations when they refer to different dates. [Roster import](../../apps/web/src/features/users/EnrollmentPage.tsx) · [Late enrollment](../../apps/web/src/features/users/LateEnrollment.tsx) | Use examples that say which date from the registrar to enter. |

### Catalog, inventory, shelves, and floor plan

| Priority | Finding | What the user needs |
| --- | --- | --- |
| Medium | Add research only places a minimum on the abstract before review. The year is free text and backend errors are listed under raw field keys. [Add research](../../apps/web/src/features/catalog/AddResearchModal.tsx) | Explain the year format and abstract minimum before review, then attach field errors to readable labels. |
| Medium | The research publish button checks the caller's location list as well as the loaded managed compartments. The form can stay disabled even when its shelf picker allows a valid placement if those lists differ. [Add research](../../apps/web/src/features/catalog/AddResearchModal.tsx) | Use the same managed shelf source for the picker and publish eligibility. |
| Medium | Reviewing an import row can reach Save this choice before a matching library title has been selected. The placement guard checks compartments, then the request handles the remaining missing selections. [Holdings import row](../../apps/web/src/features/catalog/HoldingsImportRow.tsx) | Explain the missing matching title beside the selector before saving. |
| Medium | When a copy has history, the inventory removal dialog discovers the archive requirement after attempting Delete. It then switches mode and asks for a reason. [Inventory removal](../../apps/web/src/features/inventory/InventoryRemovalDialog.tsx) | If history eligibility is already known, start with Archive. Preserve the server fallback for changes made by another staff member. |
| Medium | The Dewey range form allows saving one endpoint or a reversed range and reports the error after the request. [Shelf suggestions](../../apps/web/src/features/shelves/ShelfSuggestionsDialog.tsx) | State that both values may be empty, and show the missing or out-of-order endpoint inline when editing a range. |
| Medium | The public-file upload groups a missing PDF, blank permission basis, and unchecked confirmation into one message. A user with a PDF selected may think they need to reselect it. [Catalog details](../../apps/web/src/features/catalog/CatalogDetailsPanel.tsx) | Show the specific missing item and keep the file preview ready for retry. |
| Medium | Collection review converts cleared numeric inputs to zero via `Number('')`. A cleared minimum can become a saved zero without a fresh choice. [Collection review](../../apps/web/src/features/catalog/CollectionReviewPage.tsx) | Keep the editable value blank until the user explicitly enters a number. |
| Polish | Book and research screens expose terms such as Shelf placement, accession, and DDC together. Dewey suggestions switch between DDC and Dewey Decimal within the same dialog. [Shelf suggestions](../../apps/web/src/features/shelves/ShelfSuggestionsDialog.tsx) · [Add book](../../apps/web/src/features/catalog/AddMultipleCopiesModal.tsx) | Use Dewey number consistently and explain accession number where someone must type it. |
| Polish | Delete confirmation can disable the action on a wrong accession with no inline mismatch message. [Inventory removal](../../apps/web/src/features/inventory/InventoryRemovalDialog.tsx) | Tell the user what mismatched while keeping the copy's accession in view. |

### Circulation, reservations, attendance, and clearance

| Priority | Finding | What the user needs |
| --- | --- | --- |
| Medium | Damage follow-up checks the decision reason and closing reason only inside click handlers. The rejection is outside the fields. [Damage follow-up](../../apps/web/src/features/circulation/DamageCasesPanel.tsx) | Show the empty required reason beside the action and keep the last decision visible. |
| Medium | Return disables Confirm return after selecting Damaged and leaving the note empty. The field previously looked the same as it did for other conditions. The marker now changes, but the disabled button still needs an explanation. [Return](../../apps/web/src/features/circulation/CirculationReturnDialog.tsx) | Explain below the note that staff must describe damage before confirming. |
| Medium | The clearance schedule checks for missing days and reversed hours on Review, then shows a form-level error. [Clearance schedule](../../apps/web/src/features/clearance/ClearanceScheduleEditor.tsx) | Put the date and time errors next to their controls and keep the selected dates. |
| Medium | Event scheduling sets the earliest end to the start time. Native inputs accept equality, so a zero-length event can reach review. [Library operations](../../apps/web/src/features/attendance/LibraryOperationsPanel.tsx) | Check that the end is strictly later before opening review. |
| Fixed | The attendance capacity form could open review with a blank or short reason. The API rejected it only after confirmation. [Attendance settings](../../apps/web/src/features/attendance/AdminAttendancePage.tsx) | The required reason now shows an inline error before review when the trimmed reason is shorter than three characters. |
| Medium | Attendance entry blocks confirmation until the borrower selects a purpose. The form relies on the disabled button to communicate the missing selection. [Attendance confirmation](../../apps/web/src/features/attendance/AttendanceConfirmationPrompt.tsx) | Prompt the borrower to choose a purpose, then show the entry time and next step. |
| Medium | Reports accept a To date earlier than From. Applying it replaces the active query and clears the previous preview while the server handles the request. [Operational reports](../../apps/web/src/features/catalog/OperationalReports.tsx) | Keep the previous report until a valid range is applied, and explain the bad range inline. |
| Polish | The 12-hour time picker offers only five-minute increments and 59, except when loading a previously saved minute. A user cannot select a valid minute such as 07. [Time picker](../../apps/web/src/components/TimeField12.tsx) | Offer every valid minute or state the actual policy if minute precision is intentionally restricted. |
| Polish | The closure reason, closure date and separate calendar selection combine several ways to choose dates. A selected calendar day takes precedence over the date range in the save handler. [Library schedule](../../apps/web/src/features/notifications/LibrarySchedulePage.tsx) | Show the effective days immediately and make the two modes explicit. |

### Fines, payments, refunds, and invoices

| Priority | Finding | What the user needs |
| --- | --- | --- |
| Fixed | Borrower checkout and staff print refund used a real-looking GCash prompt for a demo mobile number and MPIN. The borrower step also showed a fixed +63 beside an 09-format input. [Mock checkout](../../apps/web/src/features/payments/MockGcashCheckoutCard.tsx) · [Print refund](../../apps/web/src/features/printing/CompletePrintRefundDialog.tsx) | The screens identify demo credentials, tell users to keep their real MPIN private, and use one displayed number format. |
| High | Mock setup can accept any correctly formatted number and PIN and auto-verify the generated payment. This should be evaluated against the record-only requirement before staff enable it for real obligations. [GCash setup](../../apps/web/src/features/payments/GcashAvailabilitySetup.tsx) · [Mock payment service](../../apps/api/src/modules/payments/mock-gcash.service.ts) | Distinguish simulated records and balances from actual collections, and make the effect of auto-verification explicit at setup. |
| Fixed | A reference check already in flight could report stale availability after someone deleted digits. [GCash reference](../../apps/web/src/features/payments/GcashReferenceInput.tsx) | Results from an earlier value now expire when the field changes. The server still checks for duplicates when saving. |
| Medium | A lost-book cash amount can contain extra decimals. The dialog displays two decimals and rounds before sending, so text like 0.001 passes the initial positive check and can round to zero. [Lost-book settlement](../../apps/web/src/features/clearance/ConfirmLossDialog.tsx) | Validate centavo precision before review and show the exact charge. |
| Medium | Some audit-reason dialogs show only a count beside a disabled button. The reason fields in payment return and reversal now have labels, but the minimum-count descriptions still need to be linked to those fields. [Payment review](../../apps/web/src/features/payments/AdminPaymentsPage.tsx) · [Print GCash review](../../apps/web/src/features/printing/PrintGcashReviewDialog.tsx) | Announce the minimum and current error when the field receives focus. |
| Fixed | Refund review requires a 10-character note for both approval and rejection. The action-specific label omitted the minimum. [Refund requests](../../apps/web/src/features/payments/AdminRefundRequests.tsx) | The note now shows and announces the minimum for either action. |
| Medium | Invoice issuance asks staff to obtain and type an internal payment record ID from another panel. The form only checks that it is a positive integer. [Invoices](../../apps/web/src/features/invoices/AdminInvoicesPage.tsx) | Find a record by receipt or open issuance directly from that record. Show payee, amount and payment type before issue. |
| Polish | The urgency thresholds and several payment dialogs refer to audit reasons, references, balances, and processing fees with different levels of detail. [Urgent alert rules](../../apps/web/src/features/fines/UrgentAlertRules.tsx) · [Library funds](../../apps/web/src/features/payments/LibraryFundsPage.tsx) | Use the same wording for a justification and distinguish a provider reference from the library receipt number. |

### Printing, supplies, notifications, and policy setup

| Priority | Finding | What the user needs |
| --- | --- | --- |
| High | Announcement scheduling interprets `datetime-local` using the browser timezone and displays saved timestamps using Manila time. A browser set to another timezone can schedule the wrong hour. [Announcements](../../apps/web/src/features/notifications/AdminAnnouncementsPage.tsx) | Label Manila time on entry and parse the values consistently with the library schedule editor. |
| Medium | Announcement expiration can precede the scheduled publish time. The form sends both values without comparing them. [Announcements](../../apps/web/src/features/notifications/AdminAnnouncementsPage.tsx) | Validate the date order before sending and show the error next to expiration. |
| Medium | Print-price review only disables Send for a short review note and the acknowledgement checkbox. An invalid photocopy count or page range can still reach the save validation. [Print price review](../../apps/web/src/features/printing/PrintPriceReview.tsx) | Show the page count and range errors where staff enter them. |
| Medium | Printing setup converts cleared fee inputs to zero immediately. A blank field can become a no-charge setting on review. [Printing setup](../../apps/web/src/features/printing/PrintingServiceSetup.tsx) | Preserve blank input separately from an intentional ₱0.00 amount. |
| Fixed | Paper dimensions are an optional pair, but the missing partner only became apparent after saving. [Paper sizes](../../apps/web/src/features/printing/PaperSizesDialog.tsx) | The rule appears before Width and Height, and both fields show as required when either one has a value. |
| Medium | Borrowing policy time windows are optional as pairs. Incomplete or reversed windows are rejected by the review validator, and the picker auto-populates missing time parts on first selection. [Borrowing policies](../../apps/web/src/features/borrowing-policies/AdminBorrowingPoliciesPage.tsx) · [Time picker](../../apps/web/src/components/TimeField12.tsx) | Explain the pair beside the time fields and surface the affected range before review. |
| Polish | Stock entries alternate between Price and Cost labels. Both are peso amounts, but one affects the user's bill and the other records a supply expense. [Paper stock](../../apps/web/src/features/printing/PaperStockDialog.tsx) · [Ink stock](../../apps/web/src/features/printing/InkStockDialog.tsx) | Keep the distinction explicit with Cost per ream and Student price per page. |
| Medium | Form help in the shared tooltip appears on pointer hover. The tooltip is hidden from assistive technology and its trigger cannot receive keyboard focus. [Shared tooltip](../../apps/web/src/components/ui.tsx) | Put validation rules in visible, linked descriptions. Give any remaining help control its own keyboard and touch interaction. |

## Verification

The local checkout already held unrelated work. The API type check and root build stopped at a missing `markedLoanLost` test property in `clearance.service.test.ts`. The root development script pointed to the missing `tools/dev-local.mjs`, so the web workspace was started directly.

The public and personnel sign-in forms were inspected at desktop and 390 px mobile widths. Both displayed the asterisks, fit the viewport, and exposed accessible required states. Blank public sign-in showed its existing field-level messages. Protected forms were checked in source and automated tests. The Figma connector was unavailable, so the implementation reused the form styles already in the checkout.

The web type check and production build passed. All 106 focused web tests passed. The full web suite completed with 918 passing and 19 failing tests. All 19 failures reproduced when the same tests ran against the saved pre-change form source. The failures include navigation and shortcut expectations, catalog upload and maintenance, scanning, clearance and urgent-case links, grouped schedule closures, and late enrollment. Fifteen targeted API clearance runtime tests passed. The standalone root test run was interrupted during the API suite.

## Change log

| Date | Change |
| --- | --- |
| 2026-12-10 | Started web form inventory and required-marker regression coverage. |
| 2026-12-10 | Added markers and required states across form families. Corrected activation and practice payment copy and recorded remaining validation findings. |
| 2026-12-10 | Verified the web build, focused tests, and desktop and mobile sign-in. Reproduced the full-suite failures against the saved pre-change form source. |
