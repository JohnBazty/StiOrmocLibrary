# Phone push notifications (FCM)

| Field | Value |
| --- | --- |
| **Date created** | 2026-11-24 |
| **Date last updated** | 2026-11-25 |
| **Status** | inprogress |

## Why

Students and faculty should get a phone notification for time-sensitive library events (new announcement, reservation ready, due soon, overdue, new fine, clearance, print ready) even when the STI Ormoc Library Android app is closed. The web's browser push stays as it is. Emails stay as they are.

## How

Draft for review on branch `feat/phone-push`, based on `main`, independent of PR #39. Nothing here is merged, deployed or applied to a live database until John approves.

**Switch.** The whole server part is off unless `MOBILE_PUSH_ENABLED=true`. While off, `PUT /api/v1/notifications/push/phone` answers 404 `PHONE_PUSH_DISABLED` and the `phone-push` job returns `{configured:false}` without touching the database. Delivery also needs `FCM_PROJECT_ID` and `FCM_SERVICE_ACCOUNT_JSON` (the downloaded service-account key as one JSON string). The key is a Vercel secret and never goes in git.

**Migration.** `database/supabase/089_phone_push.sql` adds `phone_push_devices` and `phone_push_deliveries` (row level security on, no anon or authenticated access, safe to run twice). It is a draft: no one runs it against a live database until John approves (no `db:supabase`). Numbers 087 and 088 were taken on `main` on 2026-11-25, so this plan uses 089.

**Contract (approved by Ethan 2026-11-25, option-a; one-way, read by every installed APK).**
- FCM message, data only, no `notification` block: `message.fid` = the phone's id, `message.data = {type, count}` with `count` a string `"1"`..`"999"`, `android.priority` `HIGH`, `android.ttl` `21600s`. The target field is the constant `FCM_TARGET_FIELD = 'fid'`; plan 10-05's spike may switch it to `token`.
- `type` codes: `announcement`, `reservation_ready`, `due_soon`, `overdue`, `fine` (only a violation that carries a fine), `clearance`, `print_ready`, and `updates` for a reminders batch that mixes codes. Announcements never join a reminders batch: a run sends each phone at most two pushes, one for reminders and one for announcements.
- `GET /api/v1/notifications/push/phone`: 200 `{available:true}`; 404 `PHONE_PUSH_DISABLED` while the switch is off; 503 `PUSH_UNAVAILABLE` when FCM env is missing. Needs a signed-in session, nothing else.
- `PUT` same path, body `{id}`: 200 `{registered:true}`; 409 `PHONE_PUSH_SESSION_REQUIRED` for a token without `sessionId`; 422 `PHONE_PUSH_ID_INVALID`; 403 `PUSH_ACCOUNT_UNAVAILABLE`. One active phone per account; an id that moves accounts is rebound and its pending deliveries are dropped.
- `DELETE` same path, no body: 200 `{registered:false}`. Deactivates the caller's own phone and deletes its pending pushes; calling it twice is fine; 404 `PHONE_PUSH_DISABLED` while the switch is off.

**Who gets a push.** The existing `notifications` rows are the audience authority. A row pushes only when it belongs to the phone's user, is released (`delivered_at`), was created (`notification_timestamp`) after the phone registered, is not deleted or expired, and the phone's account, user and exact sign-in session are still live. Announcements must also still be published.

**Privacy.** The payload carries only a category code and a count. No FCM id, token, access token or message text appears in a log line, an error message or a job result.

**FCM replies.** The sender keeps its OAuth access token in memory until 5 minutes before it expires (one token request per hour per warm instance), and on a 401 from `messages:send` drops it and retries once. What `phone-push` does with each reply:

| FCM reply | Delivery row | Phone |
| --- | --- | --- |
| 2xx | Accepted | stays active |
| 404 with `UNREGISTERED`, 403 `SENDER_ID_MISMATCH` | Retired | made inactive |
| 400 `INVALID_ARGUMENT` | Failed (no retry) | stays active |
| 404 without `UNREGISTERED` (for example a wrong `FCM_PROJECT_ID`) | Pending, backoff | stays active |
| 401 after the one retry, 429, 500, 503, timeout, failed token exchange | Pending, backoff; Failed after 5 attempts | stays active |

Only the two reasons that prove a phone is gone retire it, so a configuration mistake cannot deactivate every registration. Errors and job results hold no id, token, key or provider text.

**Manual spike sender** (used by the device spike in plan 10-05; sends one real message, touches no database):

```
FCM_PROJECT_ID=<project> FCM_SERVICE_ACCOUNT_FILE=<path to the key, outside any repo>   node apps/api/scripts/send-test-phone-push.ts --id-file <file holding the phone's id> [--type reservation_ready] [--count 1] [--field fid|token]
```

It prints only `FCM status <code> <reason or ok>` and exits 0 on 2xx. Run it without arguments to see the usage line (exit 1).

## Implementation tracking

- [x] 10-01 Tracer: migration, rules, FCM sender, `PUT /push/phone`, `phone-push` job, PGlite tests (announcements only)
- [x] 10-03 Access-token cache, FCM reply handling, retire on unregistered id
- [x] 10-04 Liveness sweep, one phone per account, safe rebind, `GET` and `DELETE` routes (quiet hours are not in this plan)
- [ ] 10-06 The other six category mappings
- [ ] 10-08 Session-end paths drop the registration

## Change log

- 2026-11-24: planned (Phase 10 of the STI ILMS Mobile app).
- 2026-11-25: contract approved (option-a). Migration renumbered 087 to 089 because 087 and 088 landed on `main`. Tracer built: announcements only, one phone, one request, proven on PGlite.
- 2026-11-25: FCM reply handling (10-03): token cache, one retry on 401, retire only on UNREGISTERED or SENDER_ID_MISMATCH, manual `send-test-phone-push` script, env example entries.
- 2026-11-28: phone lifecycle (10-04): `deliver()` first switches off phones whose session, account or user is no longer live and drops every pending push of an inactive phone, so no session-end code is touched (D-16). No idle clause: an hour-old session still receives. Added `GET` and `DELETE /push/phone`; a lost race on the one-active-phone index is retried once.
