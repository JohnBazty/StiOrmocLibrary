# Operations API contract for defense revisions 9–13

**Created and updated** 2026-12-11 · **Status** `inprogress`

The frontend and both backend branches share base commit `b56651336b5f1e03837ceee49870722decae9b97`. This contract is owned by `revision/operations-backend`. The release integrates this branch with `revision/frontend` and `revision/accounts-backend` on `revision/integration`.

The defense requirements apply to pickup dates, queue visibility, copy selection, overdue fines, and return review. The fields below extend the existing API. Success responses use `{ "success": true, "data": ... }`. Errors use `{ "success": false, "code": "...", "message": "..." }` and may include `details`.

## 9. Scheduled pickup dates

- `GET /api/v1/borrowing-schedules/dates` requires a signed-in student or faculty account and the existing service checks. The response contains `available: boolean`, `dates: string[]`, `semesterEnd: string | null`, `windowDays: 7`, `windowStart: string`, `windowEnd: string`, and `includesToday: true`. Dates are `YYYY-MM-DD`. The Manila server date and the sixth day after it are inclusive. `dates` contains eligible choices after applying the semester, opening schedule, closures, and today's pickup cutoff. Use `dates` for selectable choices.
- `POST /api/v1/borrowing-schedules` retains the current booking request fields and `201` response. The server validates the pickup `date` again. `422 SCHEDULE_OUTSIDE_WINDOW` means a date falls outside the current range. `422 SCHEDULE_PICKUP_CLOSED` means an in-range date is closed or its pickup cutoff has passed. `422 SCHEDULE_DATE_INVALID` means the date is invalid or outside the current booking semester. Use the existing cancel and rebook flow to change a date.

```json
{"available":true,"dates":["2026-12-11","2026-12-12","2026-12-14","2026-12-15","2026-12-16","2026-12-17"],"semesterEnd":"2026-12-31","windowDays":7,"windowStart":"2026-12-11","windowEnd":"2026-12-17","includesToday":true}
```

## 10. Reservation queue

`GET /api/v1/admin/reservations` requires `desk.operate`. Continue to use the existing filters and `{ items, pagination: { page, limit, total, pages } }` response. `kind=Reservation` lists unavailable-title requests. `CartHandover` is a separate request kind. A waiting reservation can have `assignedCopyId: null`, `accessionId: null`, and `barcode: null`. Continue to use the returned status and queue order. Show a request failure separately from a successful empty result.

## 11. Borrower copy selection

`GET /api/v1/catalog/books/:titleId` returns the signed-in catalog record and its `copies`. Each copy retains its internal ID, availability state, and base condition. Use the additive `conditionLabel` for the maintained condition name and `canBorrow` to show eligible choices. Keep accession numbers and barcodes out of the borrower picker.

`POST /api/v1/borrow/submit-request` accepts the existing `title_ids`, `requestId`, and `copy_selections` mapping of title ID to exact numeric copy ID. The server checks the selected copy under the existing allocation locks. Refresh choices after a stale or unavailable selection.

## 12–13. Overdue fines and return review

`POST /api/v1/admin/circulation-desk/return-preview` requires `desk.operate` and an active Librarian or Staff account. The body is `{ "barcode": "COPY-001" }`. The reply adds `isOverdue: boolean`, `proposedReturnAt: string`, `previewGeneratedAt: string`, `finePreview: OverdueFineBreakdown | null`, and `fineReviewToken: string | null` to the existing assignment fields. Timestamps include a UTC offset. In-library assignments have a null fine preview and review token. The preview reads the current assignment, policy, and opening schedule.

`POST /api/v1/admin/circulation-desk/return` uses the existing assignment fields, condition data, and unique `requestId`. Send the returned `fineReviewToken` with take-home confirmations. The server recalculates using its recorded return time. On `409 DESK_RETURN_FINE_CHANGED`, request a fresh preview and have the staff member review and confirm it. On `409 DESK_RETURN_STALE`, rescan or reload the current assignment. A successful confirmation includes `returnedAt`, `fineAmount`, `fineId`, and `fineBreakdown` on take-home returns. An identical retry with the same receipt key can replay the committed result.

Example preview calculation for a loan due at 8:59 AM on December 16 and evaluated at 9:50 AM on December 17, when the library is open 8 AM–7 PM on both days.

```json
{
  "currency": "PHP",
  "timezone": "Asia/Manila",
  "mode": "estimated",
  "isOverdue": true,
  "dueAt": "2026-12-16T08:59:00+08:00",
  "evaluatedAt": "2026-12-17T09:50:00+08:00",
  "hourlyRate": 2,
  "dailyRate": 10,
  "maximumFine": 500,
  "totalBillableHours": 13,
  "hourlySubtotal": 26,
  "billableDays": 1,
  "dailySubtotal": 10,
  "combinedBeforeCap": 36,
  "capAdjustment": 0,
  "capApplied": false,
  "finalAmount": 36,
  "hourlyByDate": [
    {"date":"2026-12-16","operatingHours":"08:00–19:00","billableMinutes":601,"billableHours":11,"rate":2,"subtotal":22,"dailyCharge":0},
    {"date":"2026-12-17","operatingHours":"08:00–19:00","billableMinutes":110,"billableHours":2,"rate":2,"subtotal":4,"dailyCharge":10}
  ],
  "notes": null
}
```

Hourly charges follow library opening hours, with upward rounding once per date. Each open calendar date after the due date adds the daily rate. The cap applies to the combined amount. Exempt borrowers can be overdue with no fine. A finalized snapshot uses `mode: "finalized"`. Fine lists (`GET /api/v1/admin/fines` and `/api/v1/fines/me`) and loan lists (`GET /api/v1/borrowing/history`, `/api/v1/borrowing/my-books`, and `/api/v1/admin/borrowing/monitor`) expose it as `fineBreakdown`. Historical records without stored calculation evidence return `null`.

## Implementation tracking

- [x] Verify the shared base and publish the API proposal.
- [x] Confirm that opening hours control billable hourly time.
- [ ] Implement and verify revisions 9–13.
- [ ] Run release checks with both teammate branches.

Accounts reserves migration `097`. Operations reserves `098` for the finalized return calculation. Releases apply individual reviewed migrations in numeric order after separate authorization.

## Change log

- 2026-12-11. Published pickup, queue, copy selection, and return contracts. Recorded the verified shared base and the opening-hours decision.
