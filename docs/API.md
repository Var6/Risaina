# Risaina API v1 — Contract

Base path: `/api/v1`. JSON everywhere. All times are ISO-8601 UTC strings. IDs are 24-hex
Mongo ObjectIds rendered as strings. The generated OpenAPI document is served at
`/docs` (UI) and `/docs/json` by the running backend and is the source of truth once the
backend exists; this file is the design contract.

## Conventions

- **Auth:** `Authorization: Bearer <accessToken>` on every route except `auth/*`, `health*`.
- **Errors:** `{ "error": { "code": "string", "message": "string", "details"?: any } }` with
  HTTP status. Codes used: `validation_failed`, `unauthorized`, `forbidden`, `not_found`,
  `conflict`, `rate_limited`, `invitation_expired`, `invitation_used`, `already_paired`,
  `not_paired`, `media_not_ready`, `payload_too_large`, `unsupported_media`, `internal`.
- **Pagination:** cursor based. Request `?limit=30&before=<cursor>`; response
  `{ items: [...], nextCursor: string | null }`. Cursors are opaque strings (createdAt+id).
- **Idempotency:** `POST /pings` and `POST /messages` require `idempotencyKey` (UUID v4).
  Replaying the same key for the same user returns the original resource with `200`.
- **Rate limits:** sensible defaults per route group; `429` with `Retry-After`.

## Shapes

```ts
User       { id, displayName, avatarMediaId: string|null, createdAt }
Partner    { id, displayName, avatarMediaId: string|null }
Couple     { id, status: 'pending'|'active'|'ended', memberIds: string[], relationshipStartDate: string|null,
             nextMeetingDate: string|null, nextMeetingLabel: string|null, sharedPreferences: {...}, createdAt }
Tokens     { accessToken, accessExpiresAt, refreshToken, refreshExpiresAt }
Preferences{ notificationsEnabled, previewInNotifications, quietHours: { enabled, start: 'HH:mm', end: 'HH:mm', timeZone },
             allowPushInQuietHours, pingCooldownSeconds, widgetPrivacy: { showPhoto, showNoteText, showEmoji }, reducedMotion }
Ping       { id, coupleId, senderId, recipientId, type, emoji, message: string|null, status: 'accepted'|'delivered'|'seen',
             createdAt, deliveredAt: string|null, seenAt: string|null, idempotencyKey }
Message    { id, coupleId, senderId, recipientId, type: 'text'|'emoji'|'photo'|'voice', text: string|null,
             mediaId: string|null, createdAt, editedAt: string|null, deletedAt: string|null, readAt: string|null, idempotencyKey }
Media      { id, coupleId, ownerId, category: 'photo'|'voice'|'avatar'|'wallpaper', mimeType, sizeBytes,
             durationMs: number|null, width: number|null, height: number|null, status: 'pending'|'ready'|'deleted', createdAt }
Memory     { id, coupleId, createdBy, mediaId, caption: string|null, takenAt: string|null, pinned: boolean, createdAt, deletedAt }
Milestone  { id, coupleId, createdBy, title, date, kind: 'anniversary'|'meeting'|'custom', visibility: 'shared', createdAt }
Event      { id, coupleId, seq: number, type: string, actorId, payload: object, createdAt }
```

## Auth

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/auth/register` | `{ email, password, displayName }` | `201 { user, tokens }` |
| POST | `/auth/login` | `{ email, password }` | `200 { user, tokens }` |
| POST | `/auth/refresh` | `{ refreshToken }` | `200 { tokens }` (rotation; reuse ⇒ session family revoked) |
| POST | `/auth/logout` | `{ refreshToken, deviceId? }` | `204` (revokes session and that device's push token) |
| POST | `/auth/password/forgot` | `{ email }` | `202` always |
| POST | `/auth/password/reset` | `{ token, newPassword }` | `204` |

## Me

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/me` | | `{ user, couple: Couple|null, partner: Partner|null, preferences }` |
| PATCH | `/me` | `{ displayName?, avatarMediaId? }` | `{ user }` |
| GET | `/me/preferences` | | `{ preferences }` |
| PUT | `/me/preferences` | `Preferences` (partial allowed) | `{ preferences }` |
| DELETE | `/me` | `{ password }` | `204` — cascades: sessions, devices, couple ended **and purged** (see "Unlink purge"), own media deleted |
| GET | `/me/export` | | `{ user, couple, pings, messages, memories, milestones }` (bounded) |

## Pairing

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/invitations` | `{}` | `201 { invitation: { id, code, expiresAt } }` — code shown once; creates a `pending` couple if none |
| GET | `/invitations/current` | | `{ invitation: { id, expiresAt, createdAt } | null }` (no code) |
| DELETE | `/invitations/:id` | | `204` revoke |
| POST | `/invitations/accept` | `{ code }` | `200 { couple, partner }` — 410 `invitation_expired`, 409 `invitation_used`/`already_paired` |
| GET | `/couple` | | `{ couple, partner }` |
| PATCH | `/couple` | `{ relationshipStartDate?, nextMeetingDate?, nextMeetingLabel?, sharedPreferences? }` | `{ couple }` |
| POST | `/couple/unlink` | `{ confirm: true }` | `204` — couple `ended`, both notified, **all couple data and media deleted** (see "Unlink purge") |

## Devices

| Method | Path | Body | Response |
|---|---|---|---|
| PUT | `/devices` | `{ deviceId, platform: 'android', token, appVersion, model?, sdkInt? }` | `204` upsert; token never returned (`sdkInt`: see "Devices and outbox hardening") |
| DELETE | `/devices/:deviceId` | | `204` |

## Pings

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/pings` | `{ type, emoji, message?, idempotencyKey }` | `201 { ping }` / `200` on replay / `429` on cooldown |
| GET | `/pings` | `?limit&before` | `{ items: Ping[], nextCursor }` |
| POST | `/pings/:id/delivered` | | `{ ping }` recipient only; idempotent |
| POST | `/pings/:id/seen` | | `{ ping }` recipient only; idempotent |

`type` ∈ `thinking_of_you | miss_you | hug | kiss | goodnight | good_morning | custom`.
`message` ≤ 140 chars. `emoji` is 1–2 grapheme clusters.

## Messages

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/messages` | `{ type, text?, mediaId?, idempotencyKey }` | `201 { message }` |
| GET | `/messages` | `?limit&before` | `{ items, nextCursor }` |
| POST | `/messages/:id/read` | | `{ message }` recipient only |
| DELETE | `/messages/:id` | | `{ message }` sender only; soft delete; media object deleted |

Rules: `text` required for `text|emoji` (≤ 2000 chars); `mediaId` required for `photo|voice`
and must be `ready`, owned by the sender, category matching.

## Media

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/media/uploads` | `{ category, mimeType, sizeBytes, durationMs?, width?, height? }` | `201 { media, upload: { url, method: 'PUT', headers, expiresAt } }` |
| POST | `/media/:id/complete` | | `{ media }` — server verifies object (HEAD + magic bytes) |
| GET | `/media/:id/url` | | `{ url, expiresAt }` short-lived, membership-checked |
| DELETE | `/media/:id` | | `204` owner only |

Limits (defaults, env-configurable): photo ≤ 10 MB (`image/jpeg|png|webp|heic`), voice ≤ 8 MB
and ≤ 180 s (`audio/mp4|audio/aac|audio/ogg`), avatar ≤ 3 MB, wallpaper ≤ 12 MB.

## Memories & milestones

| Method | Path | Body |
|---|---|---|
| POST | `/memories` | `{ mediaId, caption?, takenAt? }` |
| GET | `/memories` | `?limit&before&pinned` |
| PATCH | `/memories/:id` | `{ caption?, pinned? }` |
| DELETE | `/memories/:id` | |
| POST | `/milestones` | `{ title, date, kind }` |
| GET | `/milestones` | |
| PATCH | `/milestones/:id` | `{ title?, date?, kind? }` |
| DELETE | `/milestones/:id` | |

## Events & realtime

| Method | Path | | |
|---|---|---|---|
| GET | `/events` | `?since=<seq>&limit=200` | `{ items: Event[], latestSeq }` (after an unlink: see "Unlink purge") |
| WS | `/ws` | see below | |

WebSocket protocol:
1. Client connects (no token in URL). Within 5 s sends `{ "type": "auth", "token": "<access>" }`.
2. Server replies `{ "type": "ready", "coupleId", "latestSeq" }` or closes with 4401.
3. Client sends `{ "type": "sync", "since": <seq> }`; server streams `{ "type": "event", "event": Event }` for each missed event then `{ "type": "synced" }`.
4. Live events arrive as `{ "type": "event", "event" }`. Client acks nothing; it persists `seq`.
5. Heartbeat: server pings every 30 s; client replies pong (Ktor handles). Idle 90 s ⇒ close.
6. Server may send `{ "type": "revoked" }` and close 4403 when the couple ends or session is revoked.

Event types: `ping.created`, `ping.delivered`, `ping.seen`, `message.created`, `message.read`,
`message.deleted`, `media.ready`, `memory.created`, `memory.updated`, `memory.deleted`,
`milestone.created`, `milestone.updated`, `milestone.deleted`, `couple.updated`,
`couple.unlinked`, `partner.updated`.

Push (FCM data message) payload mirrors a minimal event: `{ type, eventId, coupleId, seq }`, plus `pr` and
`ref` (see "Push delivery and delivery health" for both and for the priority of each type).

## Health

`GET /health` → `{ status: 'ok', version, uptimeSeconds, checks: { mongo, storage, push } }`.
`GET /health/ready` → 200/503.

## Event payload shapes

| Event type | `payload` |
|---|---|
| `ping.created` | `{ ping: Ping }` |
| `ping.delivered` | `{ pingId, deliveredAt }` |
| `ping.seen` | `{ pingId, seenAt }` |
| `message.created` | `{ message: Message }` |
| `message.read` | `{ messageId, readAt }` |
| `message.deleted` | `{ messageId, deletedAt }` |
| `media.ready` | `{ media: Media }` |
| `memory.created` / `memory.updated` | `{ memory: Memory }` |
| `memory.deleted` | `{ memoryId, deletedAt }` |
| `milestone.created` / `milestone.updated` | `{ milestone: Milestone }` |
| `milestone.deleted` | `{ milestoneId }` |
| `couple.updated` | `{ couple: Couple }` |
| `couple.unlinked` | `{ coupleId, endedAt, by }` |
| `partner.updated` | `{ partner: Partner }` |

`actorId` is the user who caused the event. Events are delivered to **both** members; clients
ignore effects that only concern the actor (for example the sender does not notify itself).

## Auth additions

Added after v1 (Google sign-in, email verification, real mailer). Additive: no existing field or
route changed shape, except that `DELETE /me` now also accepts `{ confirm: "DELETE" }`.

### `User` shape (all user responses)

```ts
User { id, displayName, avatarMediaId: string|null, createdAt,
       emailVerified: boolean,   // confirmed by 6-digit code, or the account came from Google
       hasPassword: boolean }    // false for Google-only accounts → DELETE /me uses { confirm: "DELETE" }
```

Returned by `register`, `login`, `google`, `email/verify`, `GET /me`, `PATCH /me` and `/me/export`.
`emailVerified` is informational: nothing in the app is blocked on it.

### Routes

| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| POST | `/auth/google` | none | `{ idToken: string }` (1–4096 chars) | `200 { user: User, tokens: Tokens, isNewUser: boolean }` — always 200, also when the account was created |
| POST | `/auth/email/verify` | Bearer | `{ code: string }` (exactly 6 digits; surrounding spaces trimmed) | `200 { user: User }` — idempotent once verified |
| POST | `/auth/email/resend` | Bearer | `{}` (ignored) | `202 { accepted: true }` |
| DELETE | `/me` | Bearer | `{ password }` **or** `{ confirm: "DELETE" }` | `204` |

### `POST /auth/google`

Verifies the Google ID token (RS256 against Google's JWKS; `iss` is `accounts.google.com` or
`https://accounts.google.com`; `aud` must be one of `GOOGLE_CLIENT_IDS`, the **Web** client ID the
Android app uses as `serverClientId`; `email_verified` must be `true`; `sub` required). Rate limited
like `/auth/login`.

Account resolution:
1. account whose Google `sub` matches → sign in (`isNewUser: false`);
2. else account with the same email (case-insensitive) → Google is linked, email marked verified
   (`isNewUser: false`). **If that account's email was not verified**, its password is removed and
   all its sessions are revoked first (account pre-hijacking defence); the user can set a password
   again with forgot/reset. A verified account keeps its password and sessions;
3. else a new account: `displayName` from `given_name`, then `name`, then the email local part
   (max 60 chars), no password, email verified (`isNewUser: true`).

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | missing / empty / > 4096-char `idToken` |
| 401 | `unauthorized` | bad signature, wrong audience or issuer, expired, malformed (`Invalid Google ID token`); `email_verified` not true (`Your Google account email is not verified`) |
| 409 | `conflict` | the email already belongs to an account linked to a **different** Google `sub`; or a concurrent sign-in race that persisted after retries |
| 429 | `rate_limited` | per-IP auth rate limit (`Retry-After`) |
| 503 | `google_not_configured` | `GOOGLE_CLIENT_IDS` unset on the server |

### Email verification

On `POST /auth/register` the server emails a 6-digit code valid for 30 minutes (registration
succeeds even if the email cannot be sent). Only the newest code is valid.

`POST /auth/email/verify`:

| Status | `error.code` | When |
|---|---|---|
| 200 | — | code correct (or the email was already verified) → `{ user }` with `emailVerified: true` |
| 400 | `validation_failed` | not exactly 6 digits (does not count as an attempt) |
| 400 | `verification_code_invalid` | wrong code; `error.details = { attemptsRemaining: number }` (4, 3, 2, 1) |
| 410 | `verification_code_expired` | the newest code expired, or there is no code — request a new one |
| 429 | `verification_attempts_exceeded` | the 5th wrong code, and every later try on that code (even the right one); `Retry-After` = seconds until a resend is allowed |
| 401 | `unauthorized` | missing/invalid bearer token |

`POST /auth/email/resend` (always sends a **new** code; the previous one stops working):

| Status | `error.code` | When |
|---|---|---|
| 202 | — | `{ accepted: true }` (also when delivery later fails; failures are only logged) |
| 409 | `conflict` | email already verified |
| 429 | `rate_limited` | less than 60 s since the last code, or 5 codes in the last hour (the registration email counts); `Retry-After` in seconds |
| 401 | `unauthorized` | missing/invalid bearer token |

### `DELETE /me`

- `user.hasPassword === true` → `{ "password": "…" }` (unchanged). `{ confirm }` alone ⇒ `401`.
- `user.hasPassword === false` (Google-only) → `{ "confirm": "DELETE" }` (exact, uppercase).
  A `password` ⇒ `401`.
- Neither field, or `confirm` with any other value ⇒ `400 validation_failed`.

Deleting also frees the Google identity: signing in with the same Google account later creates a
new, empty account.

### Other behaviour

- `POST /auth/login` on an account without a password returns the same `401 unauthorized`
  "Invalid email or password" as a wrong password.
- `POST /auth/password/forgot` / `reset` work for Google-only accounts and add a password.
- `GET /health` → `checks.google = { status: 'ok' | 'disabled' }`.
- New error codes: `google_not_configured`, `verification_code_invalid`,
  `verification_code_expired`, `verification_attempts_exceeded`.

## Profile & shared lists additions

Additive: existing fields keep their shape; `User`, `Partner` and `/me/export` gain fields.

### Profile fields

```ts
User    { ...as above, birthday: string|null, timeZone: string|null, shareLocalTime: boolean }
Partner { id, displayName, avatarMediaId: string|null,
          birthday: string|null,   // 'YYYY-MM-DD' or '--MM-DD' (year private)
          timeZone: string|null }  // null when unset OR that partner has shareLocalTime = false
```

`Partner` has this shape everywhere it appears: `GET /me`, `GET /couple`, `POST /invitations/accept`
and the `partner.updated` event payload. Accounts that never set the fields read
`birthday: null, timeZone: null, shareLocalTime: true`.

`PATCH /me` body (all optional, `.strict()`; unknown keys ⇒ 400):

```ts
{ displayName?: string, avatarMediaId?: string|null,
  birthday?: string|null,       // 'YYYY-MM-DD' (real date, year ≥ 1900, not in the future) or '--MM-DD' (Feb 29 allowed); null clears
  timeZone?: string|null,       // IANA id (e.g. 'Asia/Kolkata'); fixed offsets like '+05:30' rejected; null clears
  shareLocalTime?: boolean }
```

→ `200 { user: User }`. Errors: `400 validation_failed` (e.g. `2026-02-30`, `--13-01`, `Mars/Olympus`),
`401`, `404 not_found` / `409 media_not_ready` (avatar, unchanged). `timeZone` is stored as sent,
except that letter case is fixed (`europe/berlin` → `Europe/Berlin`).

`partner.updated` `{ partner: Partner }` is emitted (to the couple, when paired) whenever
`displayName`, `avatarMediaId`, `birthday`, `timeZone` or `shareLocalTime` actually changes value;
a PATCH that changes nothing emits nothing.

### Shared lists

Both partners read and edit everything in their couple. All routes: Bearer + active couple
(`409 not_paired` otherwise). An id from another couple (or a deleted list) ⇒ `404 not_found`; a
malformed id ⇒ `400 validation_failed`.

```ts
List     { id, coupleId, createdBy, updatedBy, title, kind: 'note'|'checklist', body: string,
           items: ListItem[], pinned: boolean, version: number /* ≥ 1 */, createdAt, updatedAt }
ListItem { id: string, text: string, done: boolean, doneBy: string|null, doneAt: string|null }
```

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/lists` | | `200 { items: List[] }` — pinned first, then `updatedAt` desc; max 200; deleted excluded |
| POST | `/lists` | `{ title, kind, body?, items?: [{ text, done? }], pinned? }` | `201 { list }` (`version: 1`) |
| PATCH | `/lists/:id` | `{ title?, body?, items?: [{ id?, text, done }], pinned?, expectedVersion? }` | `200 { list }` (`version` + 1) |
| DELETE | `/lists/:id` | | `204` (soft delete) |

Limits: `title` trimmed, 1–120; `body` ≤ 10000 (may be `''`, default `''`); `items` ≤ 200; item
`text` trimmed, 1–300; item `id` (PATCH) `[A-Za-z0-9_-]{1,32}`, unique within the request; `kind`
cannot be changed; ≤ 200 lists per couple (`409 conflict` on create beyond that).
Top-level bodies are strict (unknown keys ⇒ 400). Inside an item, extra keys such as `doneBy` /
`doneAt` (and `id` on POST) are accepted and ignored, so clients may echo items back as received.

Item rules (server owns `id` when omitted, `doneBy`, `doneAt`):
- `items` in PATCH **replaces the whole array** (order as sent; omitted items are removed).
- New item (no `id`, or an `id` not in the list): server assigns a 12-char id if missing; if
  `done: true` ⇒ `doneBy` = caller, `doneAt` = now, else both `null`. Same on POST.
- Existing `id`, `done` unchanged ⇒ `doneBy`/`doneAt` preserved (text may change).
- Flips to `done: true` ⇒ `doneBy` = caller, `doneAt` = now. Flips to `false` ⇒ both `null`.

Concurrency: with `expectedVersion` ≠ current version ⇒
`409 { error: { code: 'version_conflict', message, details: { list: List /* current */ } } }`.
Without `expectedVersion` the PATCH applies to the latest state (last write wins).

Rate limit: POST/PATCH/DELETE share **120 per user per minute** (`RATE_LIMIT_LIST_WRITES_PER_MIN`)
⇒ `429 rate_limited` with `Retry-After`. GET is only subject to the global per-IP limit.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | body/limits above, malformed id |
| 401 | `unauthorized` | missing/invalid token |
| 404 | `not_found` | list not in the caller's couple, or deleted |
| 409 | `not_paired` | no active couple |
| 409 | `version_conflict` | PATCH `expectedVersion` mismatch (`details.list` = current) |
| 409 | `conflict` | 200-lists-per-couple cap (POST) |
| 429 | `rate_limited` | list write budget exceeded |

Events (both members, like all events):

| Event type | `payload` |
|---|---|
| `list.created` / `list.updated` | `{ list: List }` |
| `list.deleted` | `{ listId }` |

`GET /me/export` adds `lists: List[]` (non-deleted, bounded to 1000, counted in `truncated`).

Later additions (format fields `marker`/`checkboxes`, `addedBy`/`addedAt` on items, `GET /lists/:id`,
`POST /lists/:id/convert`, `clientKey` on create): see "Lists, calendar, wake together (2026-10-29)".

Note for servers whose MongoDB user lacks `dbAdmin`: a database created by an earlier version keeps
an `events` validator that rejects `list.*`. The list request still succeeds; the event is sent live
over the WebSocket but is not stored (absent from `GET /events` and sync replay; no FCM push).
Clients should refresh `GET /lists` on app open / reconnect rather than rely on replay alone.

## Auto-memories, view-once photos, widget board, SOS, weather city

Additive: every existing field keeps its shape. Rows written before these features lack the new
fields; the server reads them as the defaults below, so clients always receive the full shape.

### Changed shapes

```ts
Message { ...as above,
          viewOnce: boolean,          // false for everything except view-once photos
          openedAt: string|null,      // when the recipient opened a view-once photo
          viewOnceExpired: boolean }  // view-once photo purged unopened (openedAt stays null)
Memory  { ...as above, sourceMessageId: string|null }   // chat photo it came from; null = manual memory
User    { ...as above, city: City|null, shareWeather: boolean /* default true */ }
Partner { ...as above, city: City|null }                 // null when unset OR that partner has shareWeather = false
City    { name: string, latitude: number, longitude: number }   // coordinates rounded to 2 decimals
WidgetBoard { authorId, note: string|null, emoji: string|null, mood: string|null,
              photoMediaId: string|null, updatedAt }
Sos     { id, coupleId, senderId, recipientId, message: string|null, createdAt, acknowledgedAt: string|null }
```

`GET /me/export` adds `sos: Sos[]` (bounded to 1000, counted in `truncated`) and
`widgetBoards: WidgetBoard[]` (both boards of the couple). View-once messages are exported with
`mediaId: null` (the row itself is kept).

### Auto-memories from chat photos

- `POST /messages` with `type: 'photo'` and no `viewOnce` creates a memory
  `{ mediaId, caption: null, takenAt: message.createdAt, createdBy: sender, sourceMessageId: message.id }`
  and emits `memory.created` (actor = sender) right after `message.created`. Idempotent replays create nothing.
- `DELETE /messages/:id` also soft-deletes that memory and emits `memory.deleted` (actor = sender).
- `DELETE /memories/:id` only soft-deletes the memory; the media object is never deleted by it, so the
  chat photo keeps working.
- `POST /memories` with a view-once media ⇒ `400 validation_failed`.

### View-once photos

`POST /messages` accepts `viewOnce?: boolean`. `viewOnce: true` with any `type` other than `photo`
⇒ `400 validation_failed` (`viewOnce: false` is accepted for every type). Additional errors:

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | the media was already sent as view-once (any new message reusing it) |
| 409 | `conflict` | `viewOnce: true` with a media already used by a live message, memory or widget board |

View-once messages never create a memory. Their media:

- `GET /media/:id/url` ⇒ `403 { error: { code: 'view_once' } }` for **both** members (always, also after opening).
- cannot be used as a memory or widget photo (`400`).

`POST /messages/:id/open` (no body; Bearer + active couple; recipient only):

→ `200 { url: string, expiresAt: string, message: Message }`. First call sets `openedAt` and emits
`message.opened` `{ messageId, openedAt }` (actor = recipient). `url` is a signed GET valid for
`VIEW_ONCE_URL_TTL_SECONDS` (default 120 s). Download it immediately; there is no second URL.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | message is not a view-once photo |
| 403 | `forbidden` | caller is the sender |
| 404 | `not_found` | not in the caller's couple, deleted, or malformed id |
| 410 | `view_once_consumed` | already opened (also the loser of two concurrent opens) |
| 410 | `view_once_expired` | purged unopened (`viewOnceExpired: true`) |
| 409 | `not_paired` | no active couple |

Server-side lifecycle (cleanup worker, every `CLEANUP_INTERVAL_MS`): opened view-once media is deleted
(storage object removed, media `status: deleted`) once `openedAt + TTL + 60 s` has passed; unopened
view-once photos older than `VIEW_ONCE_UNOPENED_DAYS` (default 7) are deleted and their message reports
`viewOnceExpired: true`, `openedAt: null`. The message row stays in the history.

### Widget board

Each partner decides what the OTHER partner's home-screen widgets show. Bearer + active couple.

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/widget-board` | | `200 { mine: WidgetBoard\|null, forMe: WidgetBoard\|null }` — `mine` = what I set for my partner, `forMe` = what my partner set for me |
| PUT | `/widget-board` | `{ note?, emoji?, mood?, photoMediaId? }` (≥ 1 key) | `200 { board: WidgetBoard }` |

PUT rules: omitted keys keep their value; `null` clears; `note`/`mood` are trimmed and `''` clears.
`note` ≤ 140, `mood` ≤ 40, `emoji` 1–2 grapheme clusters (same rule as pings). Strict body.
`photoMediaId` must be a **ready** media of the same couple, category `photo` or `wallpaper`, not
view-once; either partner's upload is fine. The partner fetches it with the normal `GET /media/:id/url`.
Rate limit: 30 PUTs per user per minute (`RATE_LIMIT_WIDGET_WRITES_PER_MIN`).

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | empty body, limits, unknown key, photo unknown / not ready / wrong category / view-once |
| 403 | `forbidden` | `photoMediaId` belongs to another couple |
| 409 | `not_paired` | no active couple |
| 429 | `rate_limited` | budget exceeded (`Retry-After`) |

Each PUT emits `widget.updated` `{ board: WidgetBoard }` (actor = author); the outbox pushes it to the
other member like any other event. Boards are deleted on unlink and on account deletion. A board's
`photoMediaId` is not cleared if that media is later deleted (e.g. the chat message is unsent); the
URL call then answers `409 media_not_ready`, so render a placeholder.

### SOS

Bearer + active couple.

| Method | Path | Body | Success |
|---|---|---|---|
| POST | `/sos` | `{ message?: string }` (trimmed, ≤ 140; `''` ⇒ null; strict) | `201 { sos: Sos }` |
| GET | `/sos` | `?limit=1..20` (default 20) | `200 { items: Sos[] }` newest first |
| POST | `/sos/:id/ack` | | `200 { sos: Sos }` recipient only; idempotent |

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | message > 140, unknown key, `limit` out of range |
| 403 | `forbidden` | ack by the sender |
| 404 | `not_found` | ack of an SOS from another couple / unknown / malformed id |
| 409 | `not_paired` | no active couple |
| 429 | `rate_limited` | more than 3 SOS by the same sender in 10 minutes (`Retry-After` = seconds until a slot frees) |

Events: `sos.raised` `{ sos: Sos }` (actor = sender); `sos.acknowledged` `{ sosId, acknowledgedAt }`
(actor = recipient, emitted once). **Push:** `sos.raised` is pushed even when the recipient has
`notificationsEnabled: false` or is inside quiet hours. It is still skipped when push is disabled on the
server (`push_disabled`) or the recipient has no device tokens (`no_tokens`). Every other event follows the
push policy in "Push delivery and delivery health" below. The SOS message is never logged.

### Weather city

`PATCH /me` additionally accepts:

```ts
{ city?: { name: string /* trimmed, 1–80 */, latitude: number /* -90..90 */, longitude: number /* -180..180 */ } | null,
  shareWeather?: boolean }
```

`city` is strict (unknown keys ⇒ 400) and the coordinates must be JSON numbers. They are rounded to
2 decimals (`25.594095` ⇒ `25.59`). `null` clears. Changing `city` or `shareWeather` emits
`partner.updated` `{ partner: Partner }`; a PATCH that changes nothing emits nothing.

### New event types

| Event type | `payload` |
|---|---|
| `message.opened` | `{ messageId, openedAt }` |
| `widget.updated` | `{ board: WidgetBoard }` |
| `sos.raised` | `{ sos: Sos }` |
| `sos.acknowledged` | `{ sosId, acknowledgedAt }` |

Push payload is unchanged: `{ type, eventId, coupleId, seq }`. On a database whose old `events`
validator still has the strict type enum (no `dbAdmin`), these types are delivered live over the
WebSocket only (not stored, no replay, no push); the HTTP request still succeeds. Fresh databases use
the dotted-name pattern and accept them.

New error codes: `view_once` (403), `view_once_consumed` (410), `view_once_expired` (410).

## Games (rock–paper–scissors with truth or dare) and shared chat wallpaper

Additive. All routes: Bearer + active couple (`409 not_paired` otherwise).

### Why games are not chat messages

The `messages` collection validator has had a strict `type: { enum: ['text','emoji','photo','voice'] }`
since v1. The production DB user cannot run `collMod`, so the stored validator on the live database would
reject `type: 'game'`. Games therefore live in their own `games` collection (new collections get the new
validator via `createCollection`, which readWrite allows) and **messages are untouched**. Clients render
games inside the chat by merging `GET /games` (and `game.updated` events) into the message timeline by
`createdAt` (a game's card can then update in place by `id`).

### Shapes

```ts
RpsMove = 'rock'|'paper'|'scissors'|'thread'
GameStatus = 'waiting'|'draw'|'revealed'|'challenged'|'chosen'|'awaiting_confirmation'|'completed'|'cancelled'

// HTTP responses: viewer-specific
Game { id, coupleId, kind: string /* 'rps' here; see More games */, createdBy, createdAt, updatedAt,
       status: GameStatus,
       myMove: RpsMove|null,          // my move in the current round
       partnerMoved: boolean,         // partner has moved in the current round
       partnerMove: RpsMove|null,     // null until BOTH moved this round (never revealed by cancel)
       winnerId: string|null, loserId: string|null,   // set when status reaches 'revealed'
       challenge: GameChallenge | null,               // null until the winner sets it
       answer: string|null,           // the loser's answer; null before 'awaiting_confirmation'
       completedAt: string|null,      // set by confirm
       round: number /* ≥ 1, +1 per rematch */ }

GameChallenge {                       // viewer-specific, see "Blind visibility"
  truth: string|null,                 // winner: always; loser: only after choosing 'truth'
  dare: string|null,                  // winner: always; loser: only after choosing 'dare'
  chosen: 'truth'|'dare'|null,        // the loser's blind pick
  by: string,                         // the winner (who wrote both)
  at: string,                         // when the challenge was set
  chosenAt: string|null,
  doneAt: string|null,                // last complete; cleared by a reject
  confirmedAt: string|null,           // winner confirmed (status completed)
  rejectNote: string|null }           // winner's note on the last reject; cleared by the next complete

// game.updated payload: viewer-neutral, NEVER contains truth/dare texts or the answer
GameEventView { id, coupleId, kind, createdBy, createdAt, updatedAt, status,
                movedBy: string[],                            // user ids that moved this round (order of moving)
                moves: { userId: string, move: RpsMove }[] | null,   // both moves once both moved, else null
                winnerId, loserId, completedAt, round,        // same as Game
                challenge: { chosen: 'truth'|'dare'|null, hasChallenge: true,
                             chosenAt: string|null, doneAt: string|null, confirmedAt: string|null } | null }
                // no `answer` key
```

To get the viewer view from an event: `myMove`/`partnerMove` = `moves?.find(userId == me / != me)?.move`
(null while `moves` is null); `partnerMoved` = `movedBy` contains the partner. The texts and the answer are
only in HTTP responses: on any `game.updated` whose `challenge` is non-null, **re-fetch `GET /games/:id`**.

### Blind visibility

Enforced server-side in every HTTP response (`GET /games/:id`, `GET /games`, write responses, `details.game`
of errors, `GET /me/export`):

| Viewer | `challenge.truth` / `challenge.dare` | `answer` |
|---|---|---|
| winner | both texts, always | from `awaiting_confirmation` on |
| loser, before `choose` | both `null` | `null` |
| loser, after `choose` | only the chosen text; the other stays `null` forever (also after completion or cancel) | from `awaiting_confirmation` on |

`answer` is shown (to both) in `awaiting_confirmation` and `completed`, and in `cancelled` if the game was
cancelled while awaiting confirmation; a reject clears it.

### Lifecycle

```
waiting ──both moved──▶ draw ──rematch──▶ waiting (round + 1, moves cleared)
        └─────────────▶ revealed ──challenge (winner: truth + dare)──▶ challenged
challenged ──choose (loser, blind)──▶ chosen ──complete (loser)──▶ awaiting_confirmation
awaiting_confirmation ──confirm (winner)──▶ completed
awaiting_confirmation ──reject (winner, optional note)──▶ chosen   (answer cleared, doneAt cleared)
any status except completed ──cancel (either)──▶ cancelled
```

Rock beats scissors, scissors beat paper and thread, paper beats rock, thread beats rock and paper. At most
one **open** game (status not `completed`/`cancelled`) per couple.

### Endpoints

| Method | Path | Body | Success | Who / when |
|---|---|---|---|---|
| GET | `/games/suggestions` | | `200 { truths: string[20], dares: string[20] }` | anyone paired |
| POST | `/games` | `{ kind: 'rps' }` | `201 { game: Game }` (`status: waiting`, `round: 1`) | no open game in the couple |
| GET | `/games` | `?limit=1..50` (default 20) | `200 { items: Game[] }` newest first (`createdAt` desc) | |
| GET | `/games/:id` | | `200 { game: Game }` | |
| POST | `/games/:id/move` | `{ move: RpsMove }` | `200 { game: Game }` | either player, status `waiting`, once per round |
| POST | `/games/:id/rematch` | (none) | `200 { game: Game }` | either player, status `draw` |
| POST | `/games/:id/challenge` | `{ truth: string, dare: string }` (each trimmed, 1–200) | `200 { game: Game }` (`challenged`) | **winner**, status `revealed` |
| POST | `/games/:id/choose` | `{ kind: 'truth'\|'dare' }` | `200 { game: Game }` (`chosen`) | **loser**, status `challenged` |
| POST | `/games/:id/complete` | optional: none, `{}` or `{ answer?: string }` (trimmed ≤ 500; `''` ⇒ null) | `200 { game: Game }` (`awaiting_confirmation`) | **loser**, status `chosen`; chosen `truth` ⇒ non-empty `answer` required (400 otherwise); for a dare it is optional |
| POST | `/games/:id/confirm` | (none) | `200 { game: Game }` (`completed`, `completedAt` + `challenge.confirmedAt` set) | **winner**, status `awaiting_confirmation` |
| POST | `/games/:id/reject` | optional: none, `{}` or `{ note?: string }` (trimmed ≤ 200; `''` ⇒ null) | `200 { game: Game }` (back to `chosen`; `answer` and `doneAt` cleared, `rejectNote` set) | **winner**, status `awaiting_confirmation` |
| POST | `/games/:id/cancel` | (none) | `200 { game: Game }` (`cancelled`) | either player, status ≠ `completed`; idempotent (already cancelled ⇒ 200, no event) |

All bodies are strict (unknown keys ⇒ 400; the old `{ kind, text }` challenge body is rejected). Bodiless
POSTs must be sent without a JSON `Content-Type` (or with `{}`). Suggestions are ≤ 200 chars, so they can be
sent as `truth`/`dare` unchanged. A truth answer submitted after a reject must again be non-empty.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | bad body / `kind` / `move` / text, answer or note length / missing `truth` or `dare` / `complete` of a chosen truth without a non-empty `answer` (`details: [{ path: '/answer' }]`) / `limit`; malformed `:id` |
| 403 | `forbidden` | right status but wrong player: challenge, confirm, reject by the loser; choose, complete by the winner |
| 404 | `not_found` | game unknown or in another couple |
| 409 | `game_in_progress` | `POST /games` while an open game exists; `details.game` = that game (viewer view) |
| 409 | `already_moved` | second move by the same player in a round; `details.game` = current game |
| 409 | `invalid_game_state` | action not allowed in the current status (move when not waiting, rematch when not draw, challenge when not revealed, choose when not challenged, complete when not chosen, confirm/reject when not awaiting_confirmation, cancel when completed); `details.game` = current game (viewer view) |
| 409 | `not_paired` | no active couple |
| 429 | `rate_limited` | more than 30 game writes per user per minute (`RATE_LIMIT_GAME_WRITES_PER_MIN`; all POSTs above except suggestions share it), `Retry-After` |

Status is checked before the role, so e.g. the winner calling `complete` on a `revealed` game gets
`409 invalid_game_state`, and on a `chosen` game gets `403 forbidden`.

### Event

| Event type | `payload` |
|---|---|
| `game.updated` | `{ game: GameEventView, action: 'created'\|'moved'\|'revealed'\|'draw'\|'rematch'\|'challenged'\|'chosen'\|'done'\|'confirmed'\|'rejected'\|'cancelled' }` |

Emitted once per successful write (actor = caller): `challenge` ⇒ `'challenged'`, `choose` ⇒ `'chosen'`,
`complete` ⇒ `'done'`, `confirm` ⇒ `'confirmed'`, `reject` ⇒ `'rejected'`. The second move of a round emits
`'revealed'` or `'draw'` with both `moves`; a first move emits `'moved'` with `moves: null` and only
`movedBy`. A move is never present in any payload (event, `GET /events`, WebSocket, push) before both
players moved, and the truth/dare texts, the answer and the reject note are never present in any event at
all. Push goes through the normal outbox to the other member, at the priority its `action` gets in "Push
delivery and delivery health" below (push data is the usual `{ type, eventId, coupleId, seq, pr }`). (If two moves race, both requests
succeed and the later event may also say `'moved'` while already carrying the revealed state: render from
`status`.)

`GET /me/export` adds `games: Game[]` (viewer-specific, newest first, bounded to 1000, counted in `truncated`).

### More games: tic-tac-toe, trivia duel, This or That

Additive (games stream). Everything above still holds for `rps`, and older apps keep working: `{ kind: 'rps' }`,
`/move` and every `Game` field they read are unchanged. New kinds: `tictactoe`, `trivia`, `this_or_that`.
Still **one open game per couple, of any kind** (`coupleId_open_unique`); the app's picker offers "End it and start".

**Tolerant reader.** In responses `kind` is a plain string (requests still validate the enum): responses are
serialized through the Zod schemas, so an enum there would turn `GET /games`, `GET /games/:id` and
`GET /me/export` into a 500 as soon as the database held a kind the running build doesn't know (for example
after a rollback). Clients must render an unknown kind as "Update Risaina to play this game".

**Prize.** `Game.prize: 'truth_or_dare' | 'none'` (absent on older games ⇒ `'truth_or_dare'`). With
`'truth_or_dare'` a decided round goes to `revealed` and the blind truth or dare above follows, for any
competitive kind. With `'none'` ("just for fun") a decided round goes straight to `completed` (winner and loser
set, `challenge: null`). This or That has no winner and always reports `'none'`.

```ts
// added to Game (HTTP, viewer-specific); rps fields stay present for every kind (myMove: null, partnerMoved: false, ...)
Game += { prize: 'truth_or_dare'|'none',
          ttt: TicTacToe | null,      // tictactoe only
          quiz: Quiz | null }         // trivia and this_or_that only

TicTacToe { board: ('x'|'o'|null)[9] /* index = row*3+col */, xId, turnId: string|null /* null once over */,
            lastCell: number|null, line: number[3]|null /* winning cells */, moveCount: 0..9,
            myMark: 'x'|'o', myTurn: boolean }

Quiz { source: 'opentdb'|'builtin'|'curated',
       attribution: string|null,      // "Questions from Open Trivia Database (opentdb.com), CC BY-SA 4.0. Category names shortened." when source is opentdb
       category: { id, name }|null,   // trivia: where the questions came from
       requestedCategoryId: number|null,  // trivia: what was asked for; null = any (send it back for "Play again")
       difficulty: 'easy'|'medium'|'hard'|null, deck: string|null,
       total: number,                 // trivia 5, this_or_that 7
       items: QuizItem[],             // see visibility below
       myAnswered, partnerAnswered,   // counts, always
       myFinished, partnerFinished,   // booleans, always
       myScore: number|null,          // trivia only, always
       partnerScore: number|null,     // trivia, once BOTH finished
       matches: number|null }         // this_or_that, once BOTH finished

QuizItem { index, text: string|null /* null for This or That */, choices: string[] /* trivia 4, this_or_that 2 */,
           category: string|null, difficulty: string|null,
           myChoice: number|null,
           correct: number|null,      // trivia: only for items the viewer already answered
           partnerChoice: number|null }  // only once BOTH finished

// added to GameEventView (events, viewer-neutral): never question text, choices, correct answers or picks
GameEventView += { prize, ttt: TicTacToe minus myMark/myTurn | null,
                   quiz: { source, categoryName, deck, total,
                           progress: { userId, answered, finished }[],
                           scores: { userId, score }[] | null,   // trivia, once both finished
                           matches: number|null } | null }
```

**Quiz visibility** (every HTTP response, `details.game` of errors and `GET /me/export`):

| | Trivia duel | This or That |
|---|---|---|
| `items` | the answered ones plus the current one (all once both finished; only answered ones after a cancel) | all 7 prompts from the start (they aren't secret) |
| `correct` | only for items the viewer answered | always null |
| `partnerChoice`, `partnerScore`, `matches` | only once both finished, never after a midway cancel | same |

**Endpoints** (same auth and shared write rate limit as above):

| Method | Path | Body | Success | Notes |
|---|---|---|---|---|
| GET | `/games/catalog` | | `200 { kinds: {kind,title,emoji,blurb,competitive}[], trivia: {questionCount, difficulties, categories: {id,name}[], attribution, attributionUrl, licenseUrl}, thisOrThat: {promptCount, decks: {id,name,emoji}[]} }` | On an older server this path hits `/games/:id` and answers `404`, which the app reads as "rps only" |
| POST | `/games` | one of `{ kind:'rps', prize?:'none' }`, `{ kind:'tictactoe', prize?:'none' }`, `{ kind:'trivia', prize?:'none', category?: 9\|11\|12\|14\|15\|17\|21\|22\|23\|27, difficulty?: 'easy'\|'medium'\|'hard' }`, `{ kind:'this_or_that', deck?: 'mix'\|'everyday'\|'us'\|'travel_food'\|'dreams' }` | `201 { game }` | Strict per kind. `prize` accepts only `'none'`: the default is expressed by leaving it out, so a "Play again" body is valid on every server version. Trivia waits up to `TRIVIA_TIMEOUT_MS` for questions |
| POST | `/games/:id/play` | one of `{ kind:'rps', move }`, `{ kind:'tictactoe', cell: 0..8 }`, `{ kind:'trivia', item: 0..4, choice: 0..3 }`, `{ kind:'this_or_that', picks: (0\|1)[] }` | `200 { game }` | `kind` must match the game. Trivia: `item` must be the next unanswered one, so a retried answer gets `409 already_moved`, never the next question. This or That: all picks in one request, one per prompt, in order |
| POST | `/games/:id/end` | (none) | `200 { game }` (`completed`, no winner) | Either player, status `draw` only; calls the draw off |
| POST | `/games/:id/rematch` | (none) | `200 { game }` | Status `draw` (rps, tictactoe, trivia). Tic-tac-toe: board cleared, X swaps (the previous O moves first). Trivia: 5 new questions, both players reset. This or That never draws |

Order of checks on `/play` and `/move`: the kind (`400`, message "Update Risaina to play this game",
`details: [{ path: '/kind' }]`), then the status (`409 invalid_game_state`), then the turn or role, then the move.
So an older app tapping on a newer kind of game, even a finished one, is always told to update.

| Status | `error.code` | When |
|---|---|---|
| 409 | `not_your_turn` | tic-tac-toe move by the player whose turn it isn't; `details.game` |
| 409 | `invalid_move` | tic-tac-toe cell already taken; trivia `item` ahead of the next unanswered one ("Answer question n first"); `details.game` |
| 409 | `already_moved` | trivia `item` already answered; This or That picks already sent |
| 400 | `validation_failed` | kind mismatch (path `/kind`); This or That `picks` of the wrong length (path `/picks`); option on the wrong kind |

**Rules.**
- Tic-tac-toe: the invitee plays X and moves first; X swaps on each rematch. A line ⇒ `revealed` (or
  `completed` with prize `'none'`), a full board ⇒ `draw`. Each move is one conditional write on
  `moveCount` and `turnId`, so two taps can never both land.
- Trivia duel: 5 questions fetched **server-side** from Open Trivia Database (one curated category; "any"
  picks a random curated one; base64; 3.5 s timeout; one call per 5.5 s per process). On a timeout, network
  error, rate limit (HTTP 429 with `response_code` 5), bad answer or within the throttle it falls back to a
  built-in set written in-house (`source: 'builtin'`). Answers are sequential and final; when both finished,
  the higher score wins, equal scores are a `draw`.
- This or That: 7 curated PG prompts from a deck, avoiding the couple's last 5 rounds when possible. When both
  sent their picks the game is `completed` with `quiz.matches` (no winner, no prize).

**Events.** Still `game.updated`. New actions: `answered` (one trivia answer that didn't finish the player's
set), `finished` (this player is done, the partner isn't), `matched` (This or That, both done) and `ended` (a
draw called off). Whether an action is pushed is decided by the outbox push policy (delivery stream), not by
the games module. Under that policy `answered`, `cancelled` and `ended` are stored and sent live over the
WebSocket but not pushed; the others are pushed to the partner. Until the policy is merged, every
`game.updated` is pushed at high priority, these three included, and they show no notification. FCM may
deprioritize an app whose high-priority pushes don't lead to a visible notification, so the games backend must
not reach production before the delivery policy.

**Rollout.** Deploy the tolerant-reader commit first, then the games backend, then the APK on both phones.
Before any rollback of the games backend, cancel open games of the new kinds: an older build's
`findOpen` would still see them and block new rps games.

### Shared chat wallpaper

```ts
Couple.sharedPreferences = { ...flat client keys (string|number|boolean),
                             chatWallpaper: ChatWallpaper | null }     // always present; null = app default
ChatWallpaper { style: 'DEFAULT'|'PAPER'|'HEARTS'|'NIGHT'|'GLOW'|'PHOTO',
                photoMediaId: string|null,    // non-null only for PHOTO
                setBy: string, setAt: string }
```

`PATCH /couple` additionally accepts `chatWallpaper: { style, photoMediaId? } | null` (either member;
`null` resets to the default; strict object):

- `style: 'PHOTO'` requires `photoMediaId`: a **ready** media of the same couple, category `photo` or
  `wallpaper`, not view-once (either partner's upload). Other styles must omit it or send `null`.
- Errors: `400 validation_failed` (unknown style, PHOTO without id, id with a non-PHOTO style, media unknown /
  not ready / wrong category / view-once), `403 forbidden` (media of another couple) — same rules as the
  widget-board photo.
- Both members download the photo with `GET /media/:id/url`.
- Emits `couple.updated { couple: Couple }` (as every `PATCH /couple`).
- `PATCH /couple { sharedPreferences }` still replaces the flat map and keeps the wallpaper; a
  `chatWallpaper` key inside `sharedPreferences` is ignored, so clients may echo the map back as received.
- Like widget photos, the wallpaper is not cleared if its media is later deleted; `GET /media/:id/url`
  then answers `409 media_not_ready` — fall back to `DEFAULT`.

New error codes: `game_in_progress` (409), `already_moved` (409), `invalid_game_state` (409).

## Unlink purge

`POST /couple/unlink { confirm: true }` and `DELETE /me` (for a paired user) end the couple and **delete
everything it created**. The response is still `204`; nothing can be recovered afterwards (offer
`GET /me/export` before unlinking).

- Deleted at once: messages, pings, memories, milestones, lists, games, widget boards, SOS alerts,
  live-location sessions, calendar entries, wake-together alarms, invitations of the couple, and every
  event of the couple **except** the final `couple.unlinked`.
- Media: all of the couple's media becomes unavailable at once; storage objects and then their media
  records are deleted in the background (failures are retried by the cleanup worker). Both members'
  `avatarMediaId` is cleared when the avatar was uploaded in this couple (avatars live under the couple's
  storage prefix); the partner receives no `partner.updated` for this (the couple is gone).
- The couple record is reduced to `status: 'ended'`, `memberIds`, `endedAt`, `endedBy`;
  `relationshipStartDate`, `nextMeetingDate`, `nextMeetingLabel` become `null`, `sharedPreferences` `{}`
  and the chat wallpaper is removed.
- `couple.unlinked { coupleId, endedAt, by }` is still delivered to the partner: live over the WebSocket
  (followed by `{ type: 'revoked' }` + close 4403) and as a push through the outbox.
- For **7 days** after the unlink, a former member who has not paired again can still read that one event:
  `GET /events?since=<seq>` answers `200 { items: [couple.unlinked] (if seq > since), latestSeq }` (instead
  of `409 not_paired`), and on the WebSocket (`ready.coupleId` is `null`) a `sync` replays it before
  `synced`. Only `couple.unlinked` is ever returned for the ended couple. After 7 days the event is deleted
  and `GET /events` is `409 not_paired` again. Once paired again, the feed is the new couple's.
- Re-pairing works as usual with a fresh invitation; the new couple starts empty (new `coupleId`, `seq`
  from 1).
- Idempotent: a second unlink is `409 not_paired`; the server re-runs the purge for 7 days to remove
  anything written concurrently with the unlink.

## Push delivery and delivery health (stream: delivery)

### Push data
FCM data-only message: `{ type, eventId, coupleId, seq, pr, ref? }`. Never content.
- `pr`: the priority the server sent (`h` high, `n` normal). The app compares it with what arrived
  (`RemoteMessage.priority` vs `originalPriority`) to spot FCM lowering this phone's pushes.
- `ref`: an opaque id, only for `message.created` (the message id) and `ping.created` (the ping id). The
  app uses it to post a quick, generic notification before it syncs, under the id the detailed one
  replaces in place, and to skip that quick alert when an earlier sync already brought the item.
- Two pushes are not couple events (no stored event, `coupleId: ""`, `seq: "0"`): `test.push` (below) and, from
  stage 9, `wedding.gift` with one extra key, `celebrationId` (see "Push to the couple on a new pledge").

### Priority per event type (`services/push/policy.ts`, `pushPolicyFor(type, payload)`)
FCM lowers an app's high-priority pushes to normal (per phone, judged over about 7 days) when they rarely
end in a visible notification. So only events the recipient SEES are high.

| Priority | Event types | FCM `android` options |
|---|---|---|
| high | `ping.created`, `message.created`, `couple.unlinked`, `widget.updated` (the app posts a quiet "<partner> updated your widget"), `location.started` (except a panic share linked to its SOS), `game.updated` with `action` ∈ created, moved, revealed, draw, rematch, challenged, chosen, done, confirmed, rejected, finished, matched, `alarm.created` / `alarm.updated` with `notify: true` (see "Wake together") | `priority: high`, ttl 1 h, no collapse key |
| high, bypasses preferences | `sos.raised`, `sos.resolved` | same |
| normal (silent: the app syncs and redraws widgets) | `ping.delivered`, `ping.seen`, `message.read`, `message.opened`, `message.deleted`, `media.ready`, `list.*`, `memory.*`, `milestone.*`, `partner.updated`, `couple.updated`, `sos.acknowledged`, `sos.delivered`, `location.stopped`, `location.started` for a panic share with an `sosId` (the app posts nothing for it; the SOS alarm is the alert), `game.updated` with any other or no action, `calendar.*` (also with `notify: true`: the app posts that notice when the sync applies the event), `alarm.created` / `alarm.updated` without `notify: true`, `alarm.deleted`, `alarm.woke`, and any type not listed | `priority: normal`, ttl 24 h, `collapseKey: "sync"` (a later silent push replaces an undelivered one) |
| none (stored, never pushed; `push.state: skipped`, `skipReason: not_pushed`) | `game.updated` with `action` ∈ answered, cancelled, ended | |

Recipient preferences (changed): with `notificationsEnabled: false` a high push is sent as a silent
**normal** push instead of being skipped, so the widgets still update; the app posts nothing. Quiet hours no
longer change the push at all: it stays high and the app posts on its silent "quiet" channels (unless
`allowPushInQuietHours`). Before, both cases were skipped for good and froze the widgets. SOS types always
stay high. Later, when FCM `AndroidConfigV2` is out of preview: high-with-notification maps to
`remote_notification` (mutable content) and normal maps to `background_sync`.

### Devices: test push and health
| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/devices/test-push` | `{ deviceId?, delaySeconds: 0–60 = 0 }` | `200 { scheduled, devices, reason: null \| 'push_disabled' \| 'no_tokens' }` |
| GET | `/devices/health` | | `200 { mine: DeviceHealth[], partner: DeviceHealth[] }` |

`test-push` sends a high `{ type: "test.push", eventId: "test-<id>", coupleId: "", seq: "0", pr: "h" }`
straight to the caller's own phones (only `deviceId` when given; never the partner; never stored as an
event; ttl 10 min). The app answers it with a visible "Test notification" even with notifications switched
off in-app, because the person asked for it. 6 per user per 10 minutes (`429 rate_limited`).

`DeviceHealth`: `{ deviceId (own phones only, else null), model, sdkInt: number|null, appVersion, updatedAt,
lastPushSentAt, lastPushAckAt, lastPushPriority: 'high'|'normal'|null, lastPushDowngraded, healthFlags: string[] }`. Tokens
are never returned. `appVersion` is the build id (`0.2.0+<git sha>`), so it shows which build a phone runs.

### Push acknowledgement (on `GET /events`)
The app says "this phone received a push" on the `GET /events` request its sync makes anyway (no extra
request inside the few seconds Android gives the push handler):
`X-Risaina-Device: <deviceId>`, `X-Risaina-Push: <priority>/<originalPriority>` (`high`|`normal` each),
optional `X-Risaina-Health: flag,flag` (≤ 16 snake_case codes such as `battery_optimized`,
`standby_rare`, `background_restricted`, `data_saver`, `notifications_off`, `channel_off`,
`force_stopped`). The server stores `lastPushAckAt`, `lastPushPriority`, `lastPushDowngraded` (sent high,
arrived normal) and `healthFlags` on that device row. Malformed headers are ignored; they never fail the
request.

### Refresh grace window
`POST /auth/refresh` accepts an optional `deviceId` (the app's install id). Presenting a refresh token that
was already rotated normally revokes the whole family. Exception: within **60 s** of the rotation, from the
same `deviceId`, while the session it was rotated into has never been used (no request with its access
token, no refresh), the server revokes that unused session and issues a fresh pair in the same family. This
covers a phone frozen or killed after the server rotated its token but before it stored the answer. The
server stores only hashes, so it cannot resend the earlier pair. A session's first authenticated request
sets its `lastUsedAt`.

## Safety: SOS receipts, "I'm safe now", test alarm and live location

Bearer + active couple unless noted. The SOS message and every coordinate are private content: they
are never logged (`REDACT_PATHS` covers `fix`, `location`, `lat`, `lng`), and coordinates never appear
in events or pushes.

### SOS additions

| Method | Path | Body | Success |
|---|---|---|---|
| POST | `/sos` | `{ message?, panic?: boolean, idempotencyKey?: string (1–64) }` (strict) | `201 { sos }`. A repeat with the same `idempotencyKey` returns the first SOS and does not count against the limit; it emits `sos.raised` only if the first request stored the SOS but never emitted it (a failed emit, a restart). `503` with `Retry-After` while another request is emitting it |
| POST | `/sos/:id/delivered` | optional device state (below) | `200 { sos }`, recipient only, idempotent: sets `deliveredAt` once, emits `sos.delivered` and stops re-pushes |
| POST | `/sos/:id/resolve` | | `200 { sos }`, sender only ("I'm safe now"), idempotent: sets `resolvedAt`, emits `sos.resolved` once and ends live sharing linked to that SOS (`location.stopped`, reason `resolved`) |
| POST | `/sos/test` | `{ delaySeconds?: 0–60 }` (default 15) | `202 { queued, devices }`: a high-priority `{ type: 'sos.test' }` push to **my own** phones after the delay. No database write, no event. 3 per user per 10 minutes. Bearer only (no couple needed) |

`Sos` gains `panic: boolean` (absent in old documents ⇒ `false`), `deliveredAt`, `resolvedAt` and
`delivery` (what the recipient's phone reported, or null). The delivered body carries device state
only, never content, so a quiet alarm can be explained afterwards on a phone without adb:
`{ priority, originalPriority, latencyMs, alarmMuted, alarmVolume (0–100), ringerMode, interruptionFilter,
notificationsEnabled, canUseFullScreenIntent, fgsStarted }`, every field optional and nullable. Unknown
keys are dropped, not refused.

Errors: `403 forbidden` (delivered by the sender, resolve by the recipient), `404 not_found` (unknown or
another couple's SOS), `429 rate_limited` (tests).

**Re-push (SosRepushWorker, every 30 s):** an SOS that is not delivered, acknowledged or resolved is
pushed again at most once a minute, for its first 10 minutes, up to 6 times, as a high-priority
`{ type: 'sos.raised', eventId, coupleId, seq, sosId, at }` (`at` = creation time in epoch ms) sent
through PushService directly. Each SOS is claimed with a conditional `findOneAndUpdate`, so two server
instances never double-send. The phone de-duplicates by SOS id and event seq, and never rings an SOS it
already rang, acknowledged or saw resolved, or one older than 6 hours.

### Live location

| Method | Path | Guards | Input | Success | Errors |
|---|---|---|---|---|---|
| GET | `/location/sharing` | couple | | `200 { mine: LiveLocation\|null, partner: LiveLocation\|null }` (expired sessions are null) | 401, 409 `not_paired` |
| POST | `/location/sharing` | couple; 20 manual starts per user per hour; panic starts have their own 20 per user per 10 minutes | `{ sessionId, mode: 'timed'\|'until_off', durationMinutes? (1–1440, required iff timed; a retry or Resume sends the time left), reason?: 'manual'\|'panic', sosId? (panic only), fix? }` | `201 { sharing }` new, `200` extended | 400; 404 (`sosId` not my SOS); 409 `location_not_sharing` (that `sessionId` was stopped), `not_paired`; 429 |
| PUT | `/location/sharing/fix` | couple; 12 per user per minute | `{ sessionId, fix }` | `200 { accepted }` | 400; 409 `location_not_sharing`, `not_paired`; 429 |
| DELETE | `/location/sharing` | bearer only (stopping always works) | query `sessionId?`, `reason?: 'stopped'\|'expired'` | `204` always | 401 |

- `fix` input: `{ lat (-90..90), lng (-180..180), accuracyM (0..1 000 000, clamped to 50 000), ageMs
  (0..600 000, how long ago the phone took it), batteryPct? (0..100) }`. `ageMs` comes from the phone's
  monotonic clock, so a phone with a wrong wall clock is still placed correctly; the server stores
  `at = now - ageMs`. Coordinates are rounded to 5 decimals. Battery is kept in both modes.
- The **phone makes `sessionId`** (an ObjectId hex) so a stop sent right after a start can name it. A stop
  that arrives before its own start leaves a 10-minute tombstone, and that start then answers `409
  location_not_sharing`. A stale stop never ends a newer session.
- Extending: a second POST for my live session updates it. A manual start never turns a panic session
  back into manual, and panic never shortens a session (a manual change can). `location.started` is
  emitted again only when the reason, the expiry (by more than a minute) or the SOS link changed.
- `PUT …/fix` always refreshes `lastSeenAt` and the idle purge, even when the fix is not newer than the
  stored one (`accepted: false`), so a phone that is sitting still still looks live. It writes no event
  and sends no push.
- `LiveLocation`: `{ sessionId, userId (sharer), reason, sosId|null, startedAt, expiresAt|null (until off),
  updatedAt, lastSeenAt, fix: { lat, lng, accuracyM, at, batteryPct|null } | null }`.
- **WebSocket frame** to the viewer only (never the sharer's own sockets), on every start, extend and
  check-in (so liveness updates even when the position did not change): `{ "type": "location",
  "location": LiveLocation }`. A check-in that loses a race with a stop sends no frame. Fire-and-forget: never stored,
  never replayed; a lost frame is replaced by the next one or by the GET the app makes on reconnect.
  Older apps ignore the unknown frame type.
- Sign-out, revoking all sessions and account deletion delete the user's sessions (partner gets
  `location.stopped`, reason `signed_out`); unlink purges both members' sessions.
- `GET /me/export` gains `liveLocation`: my own current session or null (never my partner's).

### Safety event types

| Event type | `payload` | Push |
|---|---|---|
| `sos.delivered` | `{ sosId, deliveredAt }` | normal (silent) |
| `sos.resolved` | `{ sosId, resolvedAt }` | high, skips mute settings (it stops a ringing alarm) |
| `location.started` | `{ sharing: LiveLocationSession }` (the `LiveLocation` fields without `lastSeenAt` and `fix`) | high (the partner is told sharing started); normal for a panic share linked to its SOS (the alarm is the alert) |
| `location.stopped` | `{ sessionId, userId, stoppedAt, reason: 'stopped'\|'expired'\|'resolved'\|'signed_out' }` | normal |

Push priorities are decided by the outbox's policy (delivery stream). The phone treats a push of
`{ type: 'sos.test' }` as a 5-second test alarm.

## Lists, calendar, wake together (2026-10-29)

Additive. Apps that do not know these features (v75, the current debug APK) keep working: they ignore
the new response fields and event types, never call the new routes, and every existing route, field and
event keeps its meaning. All new routes: Bearer + active couple (`409 not_paired` otherwise); a malformed
`:id` is `400`, an id that is unknown or in another couple is `404 not_found`.

New collections (`calendarEntries`, `alarms`) are created at boot with validators that have no enums and
no `additionalProperties`: the production DB user cannot change a validator later, so a future kind, mode
or field must already pass it. Zod in the API is the allow-list.

### Event types are plain strings in responses

`Event.type` in `GET /events` (and in every event frame) is a plain string in the response schema, not an
enum of the types this build knows. The values on the wire are unchanged. Before, one stored event of a
type the running build did not know (for example `calendar.created` after rolling the server back) made
`GET /events` answer 500 for the whole couple. Clients must ignore types they do not know (v75 does).

### Lists additions

```ts
List     { ...as above,
           marker: string,       // 'none' (default) | 'number' | 'bullet'; a plain string: tolerate unknown values
           checkboxes: boolean } // default true
ListItem { ...as above,
           addedBy: string|null, // who added the item; null on items from before this field
           addedAt: string|null }
```

- `POST /lists` and `PATCH /lists/:id` take optional `marker: 'none'|'number'|'bullet'` and `checkboxes:
  boolean`. Lists created before read as `'none'` / `true`. A PATCH changes only the fields it sends, so a
  v75 save (title/items only) keeps them. They are a format, not a new `kind` (`kind` stays
  `'note'|'checklist'`, and `PATCH { kind }` is still 400).
- `addedBy` / `addedAt` are server-owned, like `doneBy` / `doneAt`: stamped (caller, now) on POST items and
  on new items of a PATCH (no `id`, or an `id` the list does not have); an existing item keeps its own.
  Values sent by a client are ignored. An existing item also keeps any other field stored on it, so a field
  a later app adds survives a save from an app that sends only `id`/`text`/`done`.
- `POST /lists` takes an optional `clientKey: string` (1–64), chosen by the phone. A repeat with the same key
  in the same couple (even from the partner's account) answers `200 { list }` with the list the first request
  created and emits nothing; if that list has been deleted since: `404`. `clientKey` is not returned.
- `GET /lists/:id` → `200 { list }`; `404` when the list is deleted or not in the couple.
- `POST /lists/:id/convert { to: 'note'|'checklist', marker?, checkboxes?, expectedVersion? }` → `200 { list }`
  (`version` + 1, emits `list.updated { list }`, same 409 `version_conflict` rule as PATCH, same write budget):
  - note → checklist: each non-blank body line becomes an item, in order, after any items the note already
    holds. A leading bullet (`- `, `* `, `• `), number (`1.`, `2)`) and checkbox (`[ ]`, `[x]`, `☐`, `☑`, `✓`,
    `✅`) are stripped, in either order; a ticked box makes the item `done` (doneBy = caller). A line over
    300 characters becomes several items, cut at spaces. Once 200 items are reached, that line and every
    line after it stay in `body`, unchanged; otherwise `body` becomes `''`.
  - checklist → note: the items are written as lines below the existing body, drawn as the list was shown:
    `1. ` / `• ` by `marker`, then `☐ ` / `☑ ` when `checkboxes`, then the text (`1. ☑ milk`). Items whose line
    would take the body over 10,000 characters stay in `items`; the others are removed.
  - `to` = the current kind: only `marker` / `checkboxes` are applied.
  - `marker` / `checkboxes` in the body set the converted list's format (unchanged when omitted).
- POST, PATCH, DELETE and convert share the list write budget (`RATE_LIMIT_LIST_WRITES_PER_MIN`).

### Calendar

Events and dated to-dos the couple shares. The server stores wall-clock fields only and never works out
occurrences or reminder times: each phone expands repeats and schedules its own reminders. Occasions (the
anniversary, birthdays, the next visit, milestones) are not stored here; the app derives them.

```ts
CalendarEntry {
  id, coupleId, createdBy, updatedBy,
  kind: string,                 // 'event' | 'todo' (plain string in responses: tolerate unknown values)
  title: string,                // 1–120
  notes: string|null,           // ≤ 2000
  emoji: string|null,           // 1–2 emoji
  date: string,                 // YYYY-MM-DD: the first (or only) occurrence; a to-do's due date
  endDate: string|null,         // YYYY-MM-DD, all-day only: date ≤ endDate ≤ date + 366 days
  time: string|null,            // HH:mm; null = all day
  durationMinutes: number|null, // 1–10080, timed only
  timeZone: string|null,        // IANA zone the time is anchored to (timed only); null = each phone's own clock
  repeat: string,               // 'none' | 'weekly' | 'monthly' | 'yearly' (plain string in responses)
  repeatUntil: string|null,     // YYYY-MM-DD, inclusive, ≥ date
  reminders: number[],          // minutes before, ascending; all-day: before each phone's own all-day reminder time on the date
  remindUserIds: string[],      // members whose phones remind (a to-do's assignees); default both
  pinned: boolean,
  done: boolean, doneAt: string|null, doneBy: string|null,   // to-dos only
  source: { kind: 'message'|'list'|'list_item', messageId?, listId?, itemId? } | null,  // ids only, never copied text
  clientKey: string|null,
  version: number, createdAt, updatedAt }
```

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/calendar` | | `200 { items: CalendarEntry[] }`: all entries, by `date`, then `time` (all-day first) |
| POST | `/calendar` | `{ kind, title, date, notes?, emoji?, endDate?, time?, durationMinutes?, timeZone?, repeat? = 'none', repeatUntil?, reminders? = [], remindUserIds? = both, pinned? = false, source?, clientKey?, notifyPartner? = false }` | `201 { entry }` (`version: 1`); a repeated `clientKey` answers `200 { entry }` with the first entry and emits nothing |
| PATCH | `/calendar/:id` | any of the POST fields except `clientKey` (nullable ones accept `null` to clear), plus `done?`, `expectedVersion?`, `notifyPartner?` | `200 { entry }` (`version` + 1) |
| DELETE | `/calendar/:id` | | `204` (hard delete) |

Rules (400 `validation_failed`, with `details: [{ path, message }]`), checked on the entry **as it will be
stored**, so a PATCH that clears `time` must also clear `timeZone` and `durationMinutes`:
- `timeZone` and `durationMinutes` need a `time`; `endDate` is for all-day entries only, from `date` to
  `date` + 366 days; `repeatUntil` ≥ `date`; a to-do cannot repeat (`repeat` must be `'none'`).
- `date`, `endDate`, `repeatUntil` must be real days (`2026-02-30` is refused). `timeZone` is an IANA id
  (fixed offsets like `+05:30` are refused); its letter case is fixed as for profiles.
- `reminders`: at most 4, unique, each 0–40320 (4 weeks); stored ascending. `remindUserIds`: members of the
  couple, unique. Blank `notes` are stored as `null`.
- `done` is for to-dos only (`400 'done is only for to-dos'` on an event). `doneBy`/`doneAt` are
  server-owned: set (caller, now) when a to-do is ticked, kept while it stays ticked (a second `done: true`
  keeps the first), cleared when unticked or when the entry becomes an event.
- `source` (strict, by `kind`): `{ kind: 'message', messageId }` must be a message of the couple that is not
  deleted (`404`) and not a view-once photo (`400`); `{ kind: 'list', listId }` and
  `{ kind: 'list_item', listId, itemId }` need a list of the couple that is not deleted (`404`); the item id is
  not looked up. A source that is deleted later stays linked (the app hides or greys the chip).

Concurrency: with `expectedVersion` ≠ current version ⇒
`409 { error: { code: 'version_conflict', details: { entry: CalendarEntry /* current */ } } }`. Without it,
the PATCH applies to the latest state.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | body, rules above, malformed id |
| 404 | `not_found` | entry, source message or source list not in the couple (or deleted) |
| 409 | `version_conflict` | stale `expectedVersion` (`details.entry`) |
| 409 | `conflict` | more than 1000 entries per couple (POST) |
| 409 | `not_paired` | no active couple |
| 429 | `rate_limited` | more than 120 calendar writes per user per minute (`RATE_LIMIT_CALENDAR_WRITES_PER_MIN`; POST, PATCH and DELETE share it) |

Events (both members):

| Event type | `payload` |
|---|---|
| `calendar.created` | `{ entry: CalendarEntry, notify: boolean }` |
| `calendar.updated` | `{ entry: CalendarEntry, notify: boolean }` (also for ticking a to-do) |
| `calendar.deleted` | `{ entryId }` |

`notify` is `true` only when the request carried `notifyPartner: true`. Pushes stay normal (silent) even
then: the partner's app shows its own "<name> added … to your calendar" notice when it applies an event with
`notify: true` from the partner.

`GET /me/export` adds `calendar: CalendarEntry[]` (by date, bounded to 1000, counted in `truncated`).
Unlink and account deletion delete the couple's entries.

### Wake together

One shared alarm rule; each phone rings its own copy and reports back. Every ring is `time` on one of `days`
in the anchor `timeZone` (the creator's), or the single instant `onceAt` when `days` is empty, so both
phones ring at the same moment wherever they are.

```ts
Alarm {
  id, coupleId, createdBy, updatedBy,
  mode: string,               // 'together' (plain string in responses): do not schedule an unknown mode
  label: string|null,         // ≤ 40
  time: string,               // HH:mm in timeZone
  timeZone: string,           // IANA anchor zone
  days: number[],             // ISO weekdays 1 (Mon) … 7 (Sun), ascending; [] = once
  onceAt: string|null,        // the single ring of a one-off alarm (set exactly when days is [])
  enabled: boolean,
  snoozeMinutes: number,      // 1–30
  version: number,            // +1 on every alarm.created / alarm.updated; wake and silent reports keep it
  createdAt, updatedAt,
  members: AlarmMember[] }    // both members

AlarmMember {
  userId,
  ring: boolean,              // false: "not on my phone"
  skips: string[],            // rings this person skips (≤ 7, recent and future)
  ready: boolean|null,        // null: this phone never reported for this alarm (e.g. an older app)
  reason: string|null,        // why not ready, a snake_case code such as 'exact_alarms_off'
  armedFor: string|null,      // the next ring this phone has set
  reportedAt: string|null,
  lastWake: { occurrence, outcome: string /* 'up'|'missed' */, at, snoozes } | null }
```

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/alarms` | | `200 { items: Alarm[] }`, oldest first |
| POST | `/alarms` | `{ label?, time, timeZone, days, onceAt?, ringOnMyPhone? = true, snoozeMinutes? = 10, mode? = 'together' }` | `201 { alarm }`; the partner starts with `ring: true`, both with `ready: null` |
| PATCH | `/alarms/:id` | `{ expectedVersion (required), label?, time?, timeZone?, days?, onceAt?, enabled?, snoozeMinutes? }` | `200 { alarm }`; stale version ⇒ `409 version_conflict` with `details.alarm` |
| DELETE | `/alarms/:id` | | `204` |
| PUT | `/alarms/:id/me` | `{ ring?, skip?: { occurrence, skip: boolean } }` (at least one) | `200 { alarm }`; changes only the caller's member entry |
| POST | `/alarms/report` | `{ items: [{ alarmId, ready, reason?: string\|null, armedFor?: string\|null }] }` (≤ 10, unique ids) | `204` |
| POST | `/alarms/:id/wake` | `{ occurrence, outcome: 'up'\|'missed', at, snoozes: 0–20 }` | `200 { alarm }` |

Timestamps in bodies (`onceAt`, `occurrence`, `armedFor`, `at`) must carry `Z` or an offset
(`2026-11-02T01:00:00Z`, `2026-11-02T06:30+05:30`).

Rules (400 `validation_failed`):
- `days`: unique, 1–7. With `days: []`, `onceAt` is required, must be at `time` in `timeZone`, and must lie
  between a minute ago and 366 days ahead (that window is checked only when `onceAt` is sent, so a past
  one-off alarm can still be renamed). With days, `onceAt` must be `null` (send `onceAt: null` when switching
  a one-off alarm to repeating). The rules are checked on the alarm as it will be stored.
- `timeZone`: IANA only. `label`: ≤ 40, blank ⇒ `null`. `snoozeMinutes`: 1–30. `mode`: `'together'`.
- `PUT …/me` `skip.occurrence`: from a day ago to 366 days ahead; at most 7 skips per person (skips older than
  a day are dropped when the entry is written). A request that changes nothing answers 200 without a version
  or an event.
- `report` `reason`: a snake_case code of ≤ 32 characters. Unknown or deleted alarm ids, and other couples'
  alarms, are skipped silently.
- `wake` `occurrence`: within the last 7 days (up to a day ahead).

Behaviour:
- `PUT /alarms/:id/me` is the only way to change `ring` or `skips`, and only the caller's own. It emits
  `alarm.updated` with `change: 'member'`.
- `report`: the phone sends it after arming. Only a change of `ready` or `reason` emits `alarm.updated`
  (`change: 'member'`); `armedFor` and `reportedAt` alone are stored silently (no version, no event).
- `wake` is idempotent per member and occurrence: a repeat, or a report about an earlier ring than the one
  stored, changes nothing and emits nothing. It never silences the partner's phone. The version stays.
- `notify` on `alarm.created` / `alarm.updated` is `true` only when ALL hold for the recipient (the member who
  is not the actor): their `ring` is true, the alarm is `enabled`, the change is a create or a PATCH (never a
  member change), and their `ready !== null` (their phone reported for this alarm, so it runs a build that
  shows the notice). Only then is the push high. A new alarm's partner entry starts with `ready: null`, so
  the create of a brand-new alarm normally pushes as a silent sync; the partner's app shows its "set Wake
  together" notice when it applies the event.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | body, rules above, malformed id |
| 404 | `not_found` | alarm not in the couple (PATCH, DELETE, PUT me, wake) |
| 409 | `version_conflict` | stale `expectedVersion` (`details.alarm`) |
| 409 | `conflict` | more than 10 alarms per couple (POST) |
| 409 | `not_paired` | no active couple |
| 429 | `rate_limited` | more than 60 alarm writes per user per minute (`RATE_LIMIT_ALARM_WRITES_PER_MIN`; every POST/PATCH/PUT/DELETE above, reports included) |

Events (both members):

| Event type | `payload` | Push |
|---|---|---|
| `alarm.created` | `{ alarm, notify }` | high when `notify`, else normal |
| `alarm.updated` | `{ alarm, change: 'edited'\|'enabled'\|'member', notify }` (`'enabled'`: a PATCH that changed only `enabled`) | high when `notify`, else normal |
| `alarm.deleted` | `{ alarmId }` | normal |
| `alarm.woke` | `{ alarmId, userId, occurrence, outcome, at, snoozes }` | normal |

`GET /me/export` adds `alarms: Alarm[]`. Unlink and account deletion delete the couple's alarms.

### Devices and outbox hardening

- `PUT /devices` accepts an optional `sdkInt` (integer 21–99, the phone's `Build.VERSION.SDK_INT`). It is
  stored only when sent (a later PUT without it keeps the value) and returned as `sdkInt: number|null` in
  `GET /devices/health` for my phones and my partner's. The body stays strict otherwise.
- The cleanup worker deletes a device row of an old install (a reinstall or cleared data registers a new
  `deviceId`) only when all hold: the row was created more than 3 days ago; pushes were sent to it and none
  was acknowledged since (it never acked, or its last push is newer than its last ack); its last ack (or,
  without one, its creation) is more than 3 days old; and another row of the same user acked a push within
  the last 24 hours. A user's only row is never deleted. A wrongly pruned phone registers again when the app
  next opens.
- The outbox stores a random `push.leaseId` when it leases an event and records the result only while the
  event still carries that id, so a send that outlived its 30 s lease cannot overwrite the result of the
  worker that leased the event again.

## Celebrations: wedding and event websites (stage 1, 2026-12-05)

Additive. This is the first stage of the events and registry module (`docs/specs/2026-12-05-events-registry.md`;
the binding server and website contract is `docs/specs/2026-12-05-stage1-contract.md`). Apps that do not know it
keep working: no existing route, field or event changes, and nothing here emits couple sync events.
`GET /me/export` gains a `celebrations` field.

A celebration is a site (`risaina.app/{slug}`) with its events (`risaina.app/{slug}/{eventSlug}`). It belongs
to one account, not to a couple.

**Access.** Every route below except the public ones needs a Bearer token (`authenticate`), but **not** a
couple. A user may manage a celebration when they own it, or when its owner is the other member of the user's
**active** couple. A pending or ended couple grants nothing. Anyone else gets `404 not_found`, never 403, so ids
leak nothing. Either partner may edit, add events, reorder, publish and unpublish. Only the owner may delete the
celebration: the partner gets `403 forbidden`. Unlinking takes the partner's access away and the owner keeps the
site (the unlink purge does not touch celebrations). `DELETE /me` deletes the celebrations the user owns, with
their events. A malformed `:id` or `:eventId` is `400`.

### Shapes

```ts
Celebration {
  id, ownerUserId,
  role: 'owner' | 'partner',                         // the caller's
  slug: string, title: string,                       // title 1–120
  partnerNames: { a: string, b: string },            // 1–60 each
  story: string|null,                                // ≤ 4000; blank is stored as null
  status: string,                                    // 'draft' | 'published' | 'archived' (tolerate unknown values)
  templateId: string,                                // 'classic' (the only template for now)
  templateSettings: object,                          // free-form per template; {} by default
  personalLinks: boolean,                            // default false
  presence: { enabled: boolean, message: string|null },  // default { false, null }; message ≤ 500
  gifts: { money: boolean, physical: boolean },      // default { false, false }; money needs a UPI (stage 7)
  upi: { upiId, payeeName, qrMediaId },              // stage 7; all null until set (see "Money gifts by UPI")
  contributorVisibility: string,                     // stage 9: always 'anonymous' (decision D6)
  timeZone: string,                                  // IANA, default 'Asia/Kolkata'
  publishedAt: string|null,                          // set by the first publish, never cleared
  version: number, createdAt, updatedAt }

CelebrationEvent {
  id, celebrationId, slug,
  kind: string,                                      // open set: engagement|haldi|mehendi|sangeet|wedding|reception|anniversary|honeymoon|custom|…
  title: string,                                     // 1–120
  description: string|null,                          // ≤ 4000
  startsAt: string, endsAt: string|null,             // ISO, answered in UTC; endsAt ≥ startsAt
  venue: { name: string|null, address: string|null, mapUrl: string|null },  // ≤ 300, ≤ 300, https:// ≤ 2000
  schedule: { time: 'HH:mm', title: string, note: string|null }[],         // ≤ 30 items; title ≤ 120, note ≤ 500
  dressCode: string|null,                            // ≤ 300
  rsvpOpen: boolean,                                 // default false
  rsvpDeadline: string|null,
  order: number,                                     // 0-based position
  version: number, createdAt, updatedAt }

PublicCelebration { slug, title, partnerNames, story, templateId, templateSettings, presence, gifts, timeZone, publishedAt }
PublicEvent       { slug, kind, title, description, startsAt, endsAt, venue, schedule, dressCode, rsvpOpen, rsvpDeadline }
```

Times in requests are ISO-8601 with `Z` or an offset (`2026-12-20T18:30:00+05:30`). A time without either is
refused. Responses give UTC (`2026-12-20T13:00:00.000Z`).

### Slugs

- Pattern `^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$` and no `--` (3–50 characters). Uppercase is refused, not
  folded.
- Celebration slugs are unique across the site. Event slugs are unique within their celebration.
- Reserved celebration slugs (answered as taken): `api dashboard signin signup signout join i c e p embed
  assets static admin app www help about privacy terms delete-account play support blog legal robots.txt
  sitemap.xml favicon.ico well-known _next new settings account login logout register auth templates`
  (`templates` since stage 11: the website's design previews live at `/templates/{id}`).
- Without a `slug`, a celebration's slug comes from the partner names: `aanya-kabir`, then `aanya-kabir-2`, and
  so on. Accents are dropped (`Zoë` → `zoe`). Names with no Latin letters give `celebration`. A derived slug that
  is reserved is numbered (`help-2`).
- Without a `slug`, an event's slug comes from its kind: `haldi`, `wedding`, `wedding-2`, and so on
  (`pre_wedding` → `pre-wedding`).
- A taken (or reserved) slug is `409 { error: { code: 'slug_taken', details: { suggestion } } }`. The suggestion
  is the first free `slug-N`.
- A celebration's slug can change only while it is not published: `409 slug_locked` otherwise (sending the
  current slug is fine). Event slugs can change at any time.

### Routes

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/celebrations` | | `200 { items: Celebration[] }`: mine and my active partner's, newest first |
| GET | `/celebrations/slug-available?slug=` | | `200 { available: true }` or `{ available: false, suggestion }` (taken or reserved). `400` if the pattern fails |
| POST | `/celebrations` | `{ title, partnerNames: { a, b }, slug?, timeZone?, story?, templateId? }` (`templateId` since stage 11) | `201 { celebration }` (draft, `version: 1`, caller is the owner) |
| GET | `/celebrations/:id` | | `200 { celebration, events: CelebrationEvent[] }`. Events by `order`, then `startsAt` |
| PATCH | `/celebrations/:id` | any of `{ title, partnerNames, slug, story, personalLinks, presence, gifts, upi, timeZone, templateId, templateSettings }`, plus `expectedVersion?` | `200 { celebration }` (`version` + 1). `gifts.money: true` without a UPI ID or QR: `409 upi_missing` (stage 7) |
| POST | `/celebrations/:id/publish` | | `200 { celebration }` (`status: 'published'`). Needs at least one event, else `422 no_events`. Already published: unchanged |
| POST | `/celebrations/:id/unpublish` | | `200 { celebration }` (`status: 'draft'`; `publishedAt` kept). Already a draft: unchanged |
| DELETE | `/celebrations/:id` | | `204`. Owner only (the partner gets `403`). Deletes its events too |
| POST | `/celebrations/:id/events` | `{ kind, title, startsAt, description?, endsAt?, venue?, schedule?, dressCode?, slug?, rsvpOpen?, rsvpDeadline? }` | `201 { event }` (`order` = after the last event) |
| PATCH | `/celebrations/:id/events/:eventId` | any field of the POST, plus `expectedVersion?` | `200 { event }` (`version` + 1) |
| DELETE | `/celebrations/:id/events/:eventId` | | `204` |
| PUT | `/celebrations/:id/events/order` | `{ ids: string[] }`: every event id exactly once | `200 { events }` in the new order. A missing, repeated or unknown id is `400`. Reordering does not change `version` |

Rules:
- The bodies are strict: an unknown field is `400`. POST `/celebrations` takes only the fields listed; the rest
  start at their defaults and change with PATCH.
- PATCH merges the nested objects `partnerNames`, `presence`, `gifts`, `upi` and `venue`: a field left out keeps its
  value. `schedule` and `templateSettings` are replaced whole. Nullable fields take `null` to clear them.
  Blank text is stored as `null`.
- `templateId` must be a free template of the server's registry (`classic` for now). Premium templates cannot
  be selected (decision D2): `409 template_coming_soon` (stage 11). An id the registry doesn't know is `400`.
- `templateSettings` must be plain JSON: keys of 1–64 `A–Z a–z 0–9 _ -`, at most 6 levels deep, arrays of at
  most 100 items, at most 10,000 characters serialized.
- `endsAt` ≥ `startsAt` is checked on the event as it will be stored.
- `kind` is lowercase letters, digits and `_` (1–32), starting with a letter.
- Concurrency: with `expectedVersion` ≠ the current version you get `409 version_conflict`, with the current
  document in `details.celebration` or `details.event`. Without `expectedVersion`, the PATCH applies to the
  latest state.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | body, query or rules above; malformed id; reorder ids |
| 401 | `unauthorized` | no or bad token |
| 403 | `forbidden` | the partner deletes the celebration |
| 404 | `not_found` | unknown celebration or event, or one the caller may not manage |
| 409 | `slug_taken` | slug in use or reserved (`details.suggestion`) |
| 409 | `slug_locked` | slug change on a published celebration |
| 409 | `version_conflict` | stale `expectedVersion` |
| 409 | `limit_reached` | more than 20 celebrations per owner, or 30 events per celebration |
| 422 | `no_events` | publishing a celebration with no events |
| 429 | `rate_limited` | more than 120 writes per user per minute (`RATE_LIMIT_CELEBRATION_WRITES_PER_MIN`; every POST, PATCH, PUT and DELETE above shares it) |

### Public pages (no account)

| Method | Path | Success |
|---|---|---|
| GET | `/public/c/:slug` | `200 { celebration: PublicCelebration, events: PublicEvent[] }` (events in order) |
| GET | `/public/c/:slug/:eventSlug` | `200 { celebration: PublicCelebration, event: PublicEvent }` |

- Only published celebrations. A draft, an archived celebration, an unknown or malformed slug, or an unknown
  event is `404 not_found`.
- The DTOs carry no ids, owner, role, order, status or version.
- `200` answers carry `Cache-Control: public, max-age=60, s-maxage=300`. A `404` carries no cache header.
- Rate-limited per IP: 120 requests per minute per route, on top of the global per-IP limit.

### Export and account deletion

`GET /me/export` adds `celebrations: { celebration: Celebration, events: CelebrationEvent[] }[]`: the
celebrations I own, newest first. It leaves out ones my partner owns. `DELETE /me` deletes the celebrations I
own and their events. Ones my partner owns stay with them.

## Partners on the website, and the app-to-website handoff (stage 2, 2026-12-05)

Additive. The binding contract is `docs/specs/2026-12-05-stage2-contract.md`. Pairing reuses the app's couple
pairing (decision D4): `POST /invitations`, `GET /invitations/current`, `DELETE /invitations/:id` and
`POST /invitations/accept` are **unchanged**. A partner invite link is `https://risaina.app/join/{code}`, where
`{code}` is the 10-character pairing code from `POST /invitations`.

### `GET /public/invitations/preview?code=` (no account)

`200 { inviterName: string, expiresAt: string }`: the inviter's display name only, for the join page.

- Only an **open, unexpired** code whose inviter still exists and is **still unpaired** answers 200. Expired,
  used, revoked, unknown, malformed and missing codes are all the same `404 not_found`, so codes can't be probed.
- The code is normalised like accept: case, dashes and spaces are ignored; O reads as 0, I and L as 1.
- `Cache-Control: private, no-store` on every answer, 404s included (stage 9; it was `no-store` on 200 only).
  Rate-limited per IP: 20 a minute (`429 rate_limited`).
- The query string never reaches the logs (the request serializer strips it).

### `POST /auth/web-handoff` (signed in)

Body `{}`. `201 { code: string, expiresAt: string }`.

- `code` is 32 random bytes in base64url (43 characters), single use, valid for **60 seconds**. Only its SHA-256
  is stored (collection `webHandoffs`, TTL index on `expiresAt`).
- At most **5 open** (unused, unexpired) codes per user: the sixth is `429 rate_limited` with `Retry-After` (until
  the oldest one expires). Also 10 requests per user per minute.
- The app then opens `https://risaina.app/auth/handoff?code=…&next=/dashboard/{id}` in the browser.
- The caller's own session is not touched.

### `POST /auth/web-handoff/exchange` (no account; the website calls it server-side)

Body `{ code: string, deviceId?: string }` (`deviceId` ≤ 128: the browser's id, bound to the new session like the
app's install id for the refresh grace window).

- `200 { user: User, tokens: Tokens }`: the same shape as `/auth/login`. A **new session** (its own family) is
  created through the same code path as login, so refresh rotation, reuse detection and logout behave the same.
- The code is consumed atomically: of several simultaneous exchanges exactly one succeeds.
- `400 invalid_code` when the code is unknown, already used, expired, malformed, or belongs to a deleted account.
- Rate-limited per IP: 20 a minute (`429 rate_limited`).

**Sign-out everywhere deletes open codes:** password reset, account deletion (`DELETE /me`) and an unverified
account claimed through Google (everything that calls `revokeAllForUser`).

### Errors (new)

| Status | Code | When |
|---|---|---|
| 400 | `invalid_code` | handoff code unknown, used, expired or malformed |
| 404 | `not_found` | invitation preview for any code that can't be accepted right now |
| 429 | `rate_limited` | preview or exchange over 20/min per IP; a sixth open handoff code |

## Guests and personal invitation links (stage 3, 2026-12-06)

Additive. The binding contract is `docs/specs/2026-12-06-stage3-contract.md` (decision D5: every event keeps
its public link; the couple can also give each guest a personal link). RSVP comes in stage 5. No existing route
changes behaviour, except that nine event slugs are now reserved (below) and deleting an event also removes it
from guests' `eventIds`. `GET /me/export` gains `celebrations[].guests`.

**Access** is the celebrations rule: the owner, or the owner's active-couple partner, may list, add, change and
delete guests and make or remove links. Anyone else gets `404`. Every write below shares the per-user
celebration write budget (`RATE_LIMIT_CELEBRATION_WRITES_PER_MIN`, default 120 a minute).

### Shapes

```ts
Guest {
  id, celebrationId,
  name: string,                        // 1–120
  phone: string|null,                  // ≤ 30
  email: string|null,                  // ≤ 254, a valid address; stored lowercase
  household: string|null,              // ≤ 120, e.g. "The Sharma family"
  partySizeMax: number,                // 1–20, default 1 (1 = one person, more = a family)
  eventIds: string[],                  // events of this celebration; [] = all events
  hasLink: boolean,                    // a personal link exists
  linkCreatedAt: string|null,          // when the current link was made
  openedAt: string|null,               // first open of a personal link
  lastOpenedAt: string|null,
  openCount: number,
  source: string,                      // 'manual' | 'import' | 'public_rsvp' (stage 5; tolerate unknown values)
  notes: string|null,                  // ≤ 1000, the couple's own
  version: number, createdAt, updatedAt }

PublicGuest { name, household, partySizeMax }
```

A `Guest` never carries the link token or its hash.

### Routes

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/celebrations/:id/guests?cursor=&limit=&q=` | | `200 { items: Guest[], nextCursor: string\|null }`. Sorted by name, ignoring case. `limit` 1–200, default 100. Pass `nextCursor` back as `cursor`. Optional `q` (≤ 120) keeps guests whose name or household contains it, ignoring case |
| POST | `/celebrations/:id/guests` | `{ name, phone?, email?, household?, partySizeMax?, eventIds?, notes? }` | `201 { guest }` (`source: 'manual'`, `version: 1`) |
| PATCH | `/celebrations/:id/guests/:guestId` | any field of the POST, plus `expectedVersion?` | `200 { guest }` (`version` + 1) |
| DELETE | `/celebrations/:id/guests/:guestId` | | `204`. Their personal link stops working |
| POST | `/celebrations/:id/guests/:guestId/link` | `{}` | `201 { url, token }`. A new link replaces the old one, which stops working at once |
| DELETE | `/celebrations/:id/guests/:guestId/link` | | `204`. The personal link stops working |

Rules:
- Bodies are strict (an unknown field is `400`). Blank text is stored as `null`; `null` clears a field.
  `eventIds` replaces the whole list. Each id must be an event of this celebration, at most once (`400` with
  `details[].path` `/eventIds/N`).
- `token` is 24 random bytes in base64url (32 characters). It is returned **only** by the link call. The server
  stores its SHA-256 and never logs it (log lines show `/public/i/[redacted]`). `url` is
  `${PUBLIC_SITE_URL}/i/${token}` (`PUBLIC_SITE_URL` defaults to `https://risaina.app`).
- A link can be made while `personalLinks` is off or the site is a draft. It opens only once the site is
  published and `personalLinks` is on.
- Making or removing a link, and a guest opening it, does not change `version`.
- At most 2,000 guests per celebration: `409 limit_reached`.
- Deleting an event removes it from every guest's `eventIds`. A guest left with `[]` is invited to all events
  (event pages are public anyway).

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | body or query rules above; bad cursor; malformed id |
| 401 | `unauthorized` | no or bad token |
| 404 | `not_found` | unknown celebration or guest, or one the caller may not manage |
| 409 | `version_conflict` | stale `expectedVersion` (`details.guest` is the current guest) |
| 409 | `limit_reached` | a 2,001st guest |
| 429 | `rate_limited` | over the per-user celebration write budget |

### `GET /public/i/:token` (no account)

`200 { celebration: PublicCelebration, events: PublicEvent[], guest: PublicGuest }`.

- `events` are only the guest's events (all events when `eventIds` is `[]`), in the site's order, with the same
  `PublicEvent` shape as `/public/c/:slug`.
- The answer never has the guest's phone, email, notes, ids, link state or any other guest.
- Each `200` records the open in one atomic update: `openedAt` the first time, `lastOpenedAt`, and
  `openCount` + 1.
- `404 not_found` (and nothing recorded) when the token is malformed, unknown, replaced or removed, the guest or
  the celebration was deleted, the celebration is not published (draft or archived), or `personalLinks` is off.
  The link works again when personal links are turned back on.
- Every answer, `404`s included, carries `Cache-Control: private, no-store`.
- Rate-limited per IP: 120 requests per minute (`429 rate_limited`), as the other public pages.

### Reserved event slugs

`registry gifts rsvp i embed photos gallery guests admin` are kept for pages under a site. Sending one as an
event's `slug` (POST or PATCH) is `400 validation_failed` with `details: [{ path: '/slug', message: 'reserved
address' }]`. A slug derived from the kind is numbered instead (`kind: 'gifts'` gives `gifts-2`). Events that
already have such a slug keep it.

### The visitor's IP behind the website (`WEB_PROXY_SECRET`)

The website calls the API from its own server, so per-IP limits would otherwise see the website's IP, and a
direct caller could set `X-Forwarded-For` itself.

- When `WEB_PROXY_SECRET` is set (at least 32 characters, the same value on Render and Vercel), per-IP rate
  limits use the IP in `X-Risaina-Client-IP` only if the request also carries `X-Risaina-Proxy: <secret>`
  (compared in constant time) and the value is a valid IPv4 or IPv6 address.
- Otherwise they use the connection IP exactly as before (`trustProxy` in production). `X-Risaina-Client-IP`
  from anyone else is ignored.
- Without `WEB_PROXY_SECRET` nothing changes.

### Export and account deletion

`GET /me/export` adds `guests: Guest[]` (by name) to each `celebrations[]` entry, without tokens or hashes.
Deleting a celebration, or the owner's account, deletes its guests and their links.

## Templates: the registry and classic's settings (stage 4, 2026-12-07)

The database stores only `templateId` and `templateSettings` (decisions D2 and D3). The server keeps a registry
of templates (`backend/src/modules/celebrations/templates.ts`), each with a `tier` and, optionally, a Zod schema
for the settings keys it knows. Adding a template is a change there and in the website's registry
(`web/src/templates/`), never in the database. Nothing here changes existing shapes or behaviour.

### `GET /templates` (signed in)

`200 { items: [{ id, tier, selectable, comingSoon }] }` (`comingSoon` since stage 11; see below).
`tier` is `'free' | 'premium'` (tolerate unknown values). Only `selectable` templates pass PATCH `templateId`;
premium ones stay "Coming soon". `401` without a token.

### Settings of `classic`

| Key | Values | Website default |
|---|---|---|
| `accent` | `rose` `marigold` `emerald` `royal` `plum` `slate` | `rose` |
| `headingStyle` | `serif` `sans` | `serif` |
| `showCountdown` | boolean | `true` |
| `showSchedule` | boolean | `true` |

- Checked on PATCH `/celebrations/:id` when the effective template (the patched `templateId`, or the current one)
  is `classic`, and the PATCH sends `templateSettings` or changes the template.
- Every key is optional; a missing key falls back to the template's default on the website.
- Unknown keys are kept, so an older server never rejects settings from a newer website. The general bounds
  (key pattern, depth, array length, 10,000 characters) still apply.
- A known key with a wrong value (including `null`) is `400 validation_failed`, with one entry per bad key in
  `details[]`, for example `{ path: '/templateSettings/accent', message }`. Nothing is stored.
- Settings stored before this stage are not re-checked by unrelated PATCHes (title, slug, …). The website drops
  values it doesn't know when it renders, so a bad stored value never breaks a page.

## Guests and RSVP (stage 5, 2026-12-08)

Additive. The binding contract is `docs/specs/2026-12-07-stage5-contract.md` (decision D5: guests reply from the
public site or from their personal link; one answer per guest per event). Guests never need an account. No
existing route changes behaviour, except:

- `GET /public/i/:token` gains `responses`;
- deleting a guest or an event also deletes their answers;
- `GET /me/export` gains `celebrations[].rsvps`.

### Shapes

```ts
PublicRsvp {                           // what a guest sees of their own answer; no ids
  eventSlug: string,
  status: string,                      // 'attending' | 'declined' | 'maybe' (tolerate unknown values)
  partySize: number,                   // 0 when declined
  giftIntent: string,                  // 'none' | 'physical' | 'money' | 'undecided'
  message: string|null,                // ≤ 500
  dietary: string|null,                // ≤ 200
  respondedAt: string,                 // first answer
  updatedAt: string }                  // latest change

Rsvp {                                 // the couple's view
  id, celebrationId, eventId, guestId,
  status, partySize, giftIntent, message, dietary,   // as PublicRsvp
  via: string,                         // 'personal' (personal link, or recorded by the couple) | 'public'
  respondedAt, updatedAt, version }

RsvpGuest { id, name, household, phone, email, source,
  possibleDuplicateOf: string|null,    // guest id a public reply looks like (never merged)
  possibleDuplicateOfName: string|null }

RsvpEventStats { eventId, invitedGuests, invitedPeople, responded, attending, attendingPeople,
  declined, maybe, noReply }
```

An answer in a request body (`RsvpAnswer`) is
`{ eventSlug, status, partySize, giftIntent?, message?, dietary? }`:

- `status` is `attending|declined|maybe`.
- `partySize` is an integer. It must be at least 1 unless the guest declined; a declined answer is stored with 0
  whatever was sent.
- `giftIntent` defaults to `undecided` on every submission (an answer is replaced as a whole).
- Blank `message` or `dietary` is stored as `null`.

### Public routes (no account)

Every route below sends `Cache-Control: private, no-store` on every answer (`400`, `404`, `409` and `429`
included). They are rate-limited per visitor IP (the `X-Risaina-Client-IP` rule of stage 3): 30 submissions a
minute per route, and 120 reads a minute for `GET /public/rsvp/mine`. A non-empty `website` field (honeypot)
gets a normal-looking success (`200` or `201`, the answers echoed, a random token) and nothing is stored or
looked up.

| Method | Path | Body | Success |
|---|---|---|---|
| POST | `/public/rsvp/personal` | `{ token, responses: RsvpAnswer[], website? }` | `200 { responses: PublicRsvp[] }` |
| POST | `/public/rsvp` | `{ slug, name, phone?, email?, responses: RsvpAnswer[], responseToken?, website? }` | `201 { responseToken, responses: PublicRsvp[] }` |
| GET | `/public/rsvp/mine?slug=&token=` | | `200 { guest: { name }, responses: PublicRsvp[] }` |
| GET | `/public/i/:token` | | as stage 3, plus `responses: PublicRsvp[]` |

`responses` in every answer lists the guest's current answers in the site's event order. Events not answered
are left out. On a personal link only the guest's own events are listed.

Rules:
- `responses` has 1–30 answers, each `eventSlug` at most once. All or nothing: if any answer fails, nothing is
  stored.
- **Personal link:** `404 not_found` exactly when `GET /public/i/:token` is `404`: the token is malformed,
  unknown, replaced or removed; the site is not published; or `personalLinks` is off. It records no open.
  - Each `eventSlug` must be one of the guest's events (`eventIds`, `[]` = all). Otherwise `400`
    (`unknown event` or `not invited to this event`).
  - `partySize` is at most the guest's `partySizeMax` (`400`, `at most N`).
  - A resubmission replaces the answer for that event (an upsert on `{eventId, guestId}`, `via: 'personal'`).
- **Public site:**
  - The site must be published (`404`).
  - `name` is 1–120 characters. `phone` (≤ 30) or `email` (a valid address) is required; without either the
    answer is `400` with `details[].path` `/phone`.
  - `partySize` is at most 10.
  - The first reply creates a guest (`source: 'public_rsvp'`) and returns `responseToken`: 24 random bytes in
    base64url (32 characters). The server keeps only its SHA-256. Keep it in `localStorage` per site.
  - Sending it back as `responseToken` updates that guest's answers (`via: 'public'`) and returns the same
    token. An unknown, malformed or other site's token starts a new reply with a new token.
  - The guest's `eventIds` become the events it answered, and its `partySizeMax` the largest party it replied
    with, so the couple's counts include it. Later replies add to both.
  - A new public guest whose normalised name and phone, or normalised name and email, match an existing guest
    gets `possibleDuplicateOf`. Names are trimmed, lowercased, with spaces collapsed; phones keep their last 10
    digits; emails are lowercased. It is only a flag: nothing is merged.
  - A site already at 2,000 guests answers `409 limit_reached`.
- **Closed events:** every answer needs the event's `rsvpOpen: true`, and the current time before
  `rsvpDeadline` when one is set. At or after the deadline, the request is `409 rsvp_closed` with
  `details: { eventSlug, eventSlugs }` (the first closed event and all of them). Nothing is stored.
- **`GET /public/rsvp/mine`:** `404` when the site is not published, or the token is unknown or belongs to
  another site. `400` without `slug` or `token`.
- These answers never include phone numbers, emails, notes, ids or other guests.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | body rules above (`details[].path` such as `/responses/0/partySize`, `/responses/1/eventSlug`, `/phone`) |
| 404 | `not_found` | personal link not usable; site not published; unknown reply token (`mine`) |
| 409 | `rsvp_closed` | an event isn't taking replies (`details.eventSlug`, `details.eventSlugs`) |
| 409 | `limit_reached` | a public reply on a site with 2,000 guests |
| 429 | `rate_limited` | over the per-IP limit |

### Owner routes

**Access** is the celebrations rule: the owner or the owner's active-couple partner, anyone else `404`, no token
`401`. Writes (PUT, DELETE and the import, dry runs included) share the per-user celebration write budget.

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/celebrations/:id/rsvps?eventId=&status=&cursor=&limit=` | | `200 { items: [{ rsvp: Rsvp, guest: RsvpGuest }], nextCursor }`. Newest first answer first. `limit` 1–200, default 100 |
| GET | `/celebrations/:id/rsvps/stats` | | `200 { events: RsvpEventStats[] }`, one per event in the site's order |
| GET | `/celebrations/:id/rsvps/export.csv` | | `200` CSV attachment |
| PUT | `/celebrations/:id/guests/:guestId/rsvps/:eventId` | `{ status, partySize, giftIntent?, message?, dietary? }` | `200 { rsvp }` |
| DELETE | `/celebrations/:id/rsvps/:rsvpId` | | `204` |
| POST | `/celebrations/:id/guests/import` | `{ rows: ImportRow[], dryRun: boolean }` | `200 { dryRun, created, skipped: [{ row, reason }], duplicates: [{ row, guestId, duplicateOfRow }] }` |

**List filters.** `status` is `attending|declined|maybe` (anything else is `400`). A bad `cursor` is `400`.
`possibleDuplicateOf` is `null` again once the guest it points to is deleted.

**Stats:**
- `invitedGuests` counts the guests whose `eventIds` include the event (`[]` = all events).
- `invitedPeople` is the sum of those guests' `partySizeMax`.
- `responded` is the number of answers for the event, so it always equals `attending + declined + maybe`.
- `attendingPeople` is the sum of `partySize` over attending answers.
- `noReply` counts invited guests with no answer for the event.

**PUT** records an answer the couple got another way, such as by phone, with `via: 'personal'`.
- It creates or replaces the answer and isn't bound by `rsvpOpen` or the deadline.
- It's `400` when the guest isn't invited to the event, or when `partySize` is 0 (unless declined) or more than
  the guest's `partySizeMax`.
- It's `404` for an unknown guest or event.

**Import.** An `ImportRow` is `{ name, phone?, email?, household?, partySizeMax?, events?, notes? }`.

- `rows` has 1–500 entries; more is `400`. The rows are parsed in the browser.
- Each row is checked on its own. A bad row is skipped with a reason, and the others still count.
- `phone` and `partySizeMax` may be numbers or text. `events` is a list of strings, or one string split on `,` or
  `;`. Unknown columns are ignored.
- `events` match an event's slug or title, ignoring case and outer spaces. A missing or empty list means all
  events.
- `row` in the answer is the 0-based index into `rows`.
- `skipped[].reason` is plain English for the couple, for example `Name is missing`, `Email is not a valid
  address`, `Party size must be a whole number from 1 to 20`, `Unknown event: Sangeet`, or `Over the limit of
  2,000 guests` (rows beyond the cap).
- `duplicates` lists rows with the same normalised name and the same phone or email (the same rules as above)
  as an existing guest (`guestId`) or as an earlier row of the batch (`duplicateOfRow`, `guestId: null`). They
  are skipped, never merged. Rows with neither phone nor email are never duplicates.
- `created` is the number of guests created (`source: 'import'`), or the number that would be on a dry run.
- `dryRun: true` writes nothing and reports exactly what the same call with `dryRun: false` would do.

**CSV export.**
- `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="<slug>-rsvps.csv"` and
  `Cache-Control: private, no-store`.
- UTF-8 with a BOM, so Excel opens Hindi names correctly. RFC 4180: CRLF line ends, fields with `,` `"` CR or LF
  in double quotes, with quotes doubled.
- One row per guest per event they are invited to or have answered, ordered by guest name and then by event
  order.
- Columns: `Guest, Household, Phone, Email, Added by, Possible duplicate of, Event, Reply, Guests, Gift,
  Message, Dietary needs, Replied via, Replied at`.
  - `Reply` is `Attending`, `Can’t make it`, `Maybe` or `No reply`.
  - `Replied at` is the latest change, as `YYYY-MM-DD HH:mm` in the site's time zone.
- A cell that starts with `=`, `+`, `-`, `@`, a tab or a CR gets a leading `'`, so a spreadsheet never runs it
  as a formula. A phone number like `+91…` therefore shows as `'+91…`.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | body or query rules above; malformed id |
| 401 | `unauthorized` | no or bad token |
| 404 | `not_found` | unknown celebration, guest, event or answer, or one the caller may not manage |
| 429 | `rate_limited` | over the per-user celebration write budget |

### Cascades and export

- Deleting a guest deletes their answers.
- Deleting an event deletes its answers, and removes it from guests' `eventIds` as before.
- Deleting a celebration or the owner's account deletes every answer (`deleteCelebrationsCascade`).
- `GET /me/export` adds `rsvps: Rsvp[]` (oldest first) to each `celebrations[]` entry. It never includes link or
  response tokens, or their hashes.

## Gift registry with reservation locking (stage 6, 2026-12-08)

Additive. The binding contract is `docs/specs/2026-12-08-stage6-contract.md`. The couple lists the gifts they'd
like; a guest reserves one, or a few of a multi-quantity gift, so two guests never buy the same thing. Guests need
no account. Money gifts are stages 7–8. No existing route changes behaviour, except:

- deleting a guest also cancels their active reservations and frees the units;
- `GET /me/export` gains `celebrations[].registryItems` and `celebrations[].reservations`.

**Privacy (D6).** Other guests see only availability ("2 of 4 still needed", "Reserved"), never who reserved or how
many each person took. A guest sees only their own reservations. Names and contacts are on owner routes only.

### Shapes

```ts
RegistryItem {                          // the couple's view
  id, celebrationId,
  name: string,                         // 1–120
  description: string|null,             // ≤ 1000
  imageUrl: string|null,                // https:// only; an external link, never downloaded (uploads: stage 10)
  productUrl: string|null,              // https:// only
  pricePaise: number|null,              // whole paise, 0 to 10,00,00,000
  quantityRequired: number,             // 1–100
  quantityReserved: number,             // units held by active and delivered reservations
  quantityDelivered: number,            // units the couple marked delivered
  remaining: number,                    // quantityRequired − quantityReserved, never below 0 (derived)
  fullyReserved: boolean,               // remaining === 0 (derived, never stored)
  status: string,                       // 'available' | 'hidden' (tolerate unknown values)
  order, version, createdAt, updatedAt }

PublicRegistryItem { id, name, description, imageUrl, productUrl, pricePaise, quantityRequired,
  remaining: number,                    // still needed
  status: string }                      // 'available' | 'fully_reserved' (tolerate unknown values)

PublicReservation { id, itemId, itemName, quantity,
  status: string }                      // 'active' | 'cancelled' | 'delivered'

Reservation {                           // the couple's view; never the manage token, its hash or the idempotency key
  id, celebrationId, itemId, guestId, quantity, status,
  via: string,                          // 'personal' | 'public'
  note: string|null,                    // the guest's note to the couple, ≤ 300
  cancelledBy: string|null,             // 'guest' | 'couple', when cancelled
  createdAt, updatedAt }

ReservationGuest { id, name, phone, email, household }
```

### Public routes (no account)

Every route below sends `Cache-Control: private, no-store` on every answer (`400`, `404`, `409` and `429`
included). They're rate-limited per visitor IP (the `X-Risaina-Client-IP` rule of stage 3): 30 a minute for
reserve and for cancel, 120 a minute for each read. **Every one is `404 not_found` unless the site is published
and `gifts.physical` is on.**

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/public/c/:slug/registry` | | `200 { items: PublicRegistryItem[] }`: hidden items left out, in the couple's order |
| POST | `/public/registry/reserve` | `{ slug, itemId, quantity, idempotencyKey, note?, token?, name?, phone?, email?, responseToken?, website? }` | `201 { reservation: PublicReservation, manageToken, responseToken }`; a repeat is `200` |
| GET | `/public/registry/mine?slug=&manageTokens=a,b&token=&responseToken=` | | `200 { reservations: PublicReservation[] }` |
| POST | `/public/registry/cancel` | `{ manageToken }` | `200 { reservation: PublicReservation }` (status `cancelled`) |

**Reserve:**
- `quantity` is 1–5. `idempotencyKey` is a uuid the browser makes once per "I'll get this" and resends on a
  retry. `note` (≤ 300) goes to the couple; blank is stored as `null`.
- **Who reserves:**
  - `token` (a personal link token): that guest, `via: 'personal'`. `404` under the rules of `GET /public/i/:token`
    (unknown, replaced or removed link, `personalLinks` off), and when the link belongs to another site. `name`,
    `phone` and `email` are ignored. `responseToken` in the answer is `null`.
  - Otherwise `via: 'public'`. A `responseToken` of this site (from RSVP or an earlier reservation) reuses its
    guest, and the same token comes back. Without a usable one, `name` (1–120) and `phone` (≤ 30) or `email` are
    required (`400` with `details[].path` `/name` and/or `/phone`). They make a new guest
    (`source: 'public_rsvp'`, `eventIds: []`, `partySizeMax: 1`, flagged with `possibleDuplicateOf` like a public
    RSVP), and its new `responseToken` comes back. Keep it as RSVP does, so RSVP and the registry share one guest
    per browser. A site at 2,000 guests answers `409 limit_reached`.
- `manageToken` is 24 random bytes in base64url (32 characters). The server keeps only its SHA-256: store it in
  `localStorage` per site to cancel later.
- **Locking.** The units are taken in one transaction with the reservation: two guests can never both get the
  last one. When too few are left: `409 not_enough_left` with `details: { remaining }`. A failed reserve stores
  nothing, not even the new guest.
- **At most 5 of one gift per guest** across their active reservations: `409 limit_reached` with
  `details: { maxPerGuest: 5, alreadyReserved }`.
- **Idempotency.** A repeat of an `idempotencyKey` on the same site returns `200` with the first reservation as it
  is now, `manageToken: null` and `responseToken: null`, and holds nothing more (even when the two requests
  race). Keep the manage token from the first answer. If that answer was lost, `mine` still shows the reservation
  through the personal link or response token.
- `404` for an unknown or hidden gift, or one of another site.
- Honeypot: a non-empty `website` gets a believable `201` (random tokens, `itemName: ''`) and nothing is stored
  or looked up.

**Mine** lists the visitor's own **active** reservations, oldest first: those named by `manageTokens`
(comma-separated, at most 50), and every active reservation of the personal-link guest (`token`) and of the
response-token guest (`responseToken`). Unknown, malformed or other sites' tokens add nothing (no error).
`400` without `slug`.

**Cancel** works only while the reservation is `active`: otherwise `409 reservation_not_active` with
`details: { status }` (`cancelled` or `delivered`). The units are free again at once (same transaction), with
`cancelledBy: 'guest'`. `404` for an unknown manage token.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | body or query rules above |
| 404 | `not_found` | site unpublished, registry off, unknown site, gift, personal link or manage token |
| 409 | `not_enough_left` | too few left (`details.remaining`) |
| 409 | `limit_reached` | more than 5 of one gift for this guest (`details.maxPerGuest`, `details.alreadyReserved`), or a site at 2,000 guests |
| 409 | `reservation_not_active` | cancelling a reservation that is already cancelled or delivered (`details.status`) |
| 429 | `rate_limited` | over the per-IP limit |

### Owner routes

**Access** is the celebrations rule: the owner or the owner's active-couple partner, anyone else `404`, no token
`401`. Writes share the per-user celebration write budget.

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/celebrations/:id/registry/items` | | `200 { items: RegistryItem[] }`, hidden ones included, in order |
| POST | `/celebrations/:id/registry/items` | `{ name, description?, imageUrl?, productUrl?, pricePaise?, quantityRequired?, status? }` | `201 { item }` (goes last; `quantityRequired` default 1, `status` default `available`) |
| PATCH | `/celebrations/:id/registry/items/:itemId` | any of the create fields, `expectedVersion?` | `200 { item }` |
| DELETE | `/celebrations/:id/registry/items/:itemId?force=true` | | `204` |
| POST | `/celebrations/:id/registry/items/reorder` | `{ itemIds: string[] }` | `200 { items }` |
| GET | `/celebrations/:id/registry/reservations?itemId=&status=&cursor=&limit=` | | `200 { items: [{ reservation: Reservation, item: { id, name }, guest: ReservationGuest\|null }], nextCursor }`, newest first, `limit` 1–200 (default 100) |
| PATCH | `/celebrations/:id/registry/reservations/:reservationId` | `{ status: 'delivered'\|'cancelled' }` | `200 { reservation }` |
| GET | `/celebrations/:id/registry/summary` | | `200 { items, totalRequired, totalReserved, totalDelivered, fullyReserved }` |

- **Items.** At most 300 per celebration (`409 limit_reached`). `imageUrl` and `productUrl` must be `https://`
  (`400`); blank or `null` clears them. `status` takes `available` or `hidden`; hidden items leave the public
  list and keep their reservations.
- **PATCH** `quantityRequired` below `quantityReserved` is `409 below_reserved` with
  `details: { quantityReserved }` (also when a reservation lands during the edit). A stale `expectedVersion` is
  `409 version_conflict` with `details.item`. Reservations and reorders don't change `version`.
- **DELETE** with active reservations is `409 has_reservations` with
  `details: { activeReservations, activeQuantity }`, unless `?force=true`: then the active reservations are
  cancelled (`cancelledBy: 'couple'`) and, like every reservation of the gift, removed with it, in one
  transaction. A gift with only cancelled or delivered reservations is deleted without `force`.
- **Reorder** takes every gift id exactly once (`400` for a duplicate, unknown or missing id).
- **Reservations list.** `status` is `active|cancelled|delivered` (anything else `400`); a bad `cursor` is `400`.
  `guest` is `null` when the couple has deleted the guest since.
- **PATCH reservation** works only on an `active` one (`409 reservation_not_active`, `details.status`).
  `delivered` adds its quantity to `quantityDelivered` and leaves `quantityReserved` as it is. `cancelled`
  (`cancelledBy: 'couple'`) frees its units. The counter moves in the same transaction.
- **Summary:** `items` is the number of gifts (hidden ones included); the totals are sums of `quantityRequired`,
  `quantityReserved` and `quantityDelivered`; `fullyReserved` counts gifts with nothing left.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | body or query rules above; malformed id |
| 401 | `unauthorized` | no or bad token |
| 404 | `not_found` | unknown celebration, gift or reservation, or one the caller may not manage |
| 409 | `limit_reached` | the 301st gift |
| 409 | `below_reserved` | `quantityRequired` below what guests reserved (`details.quantityReserved`) |
| 409 | `has_reservations` | deleting a reserved gift without `?force=true` |
| 409 | `reservation_not_active` | changing a reservation that isn't active (`details.status`) |
| 409 | `version_conflict` | stale `expectedVersion` (`details.item`) |
| 429 | `rate_limited` | over the per-user celebration write budget |

### Counters, cascades and export

- `quantityReserved` is always the sum over active and delivered reservations, and `quantityDelivered` the sum
  over delivered ones: reserve, cancel, delivered, item delete and guest delete each change the counter in the
  same transaction as the reservation.
- Deleting a gift removes its reservations. Deleting a guest cancels their active reservations
  (`cancelledBy: 'couple'`) and frees the units; their cancelled and delivered rows stay for the couple.
- Deleting a celebration or the owner's account deletes its gifts and reservations (`deleteCelebrationsCascade`).
- `GET /me/export` adds `registryItems: RegistryItem[]` (in order) and `reservations: Reservation[]` (oldest
  first) to each `celebrations[]` entry, without manage tokens, their hashes or idempotency keys.
- Transactions need a replica set. Atlas (M0 included) is one, and the tests run a one-member replica set. On a
  local standalone mongod the same steps run without a transaction.

## Money gifts by UPI, pledges and the couple's confirmation (stages 7–8, 2026-12-08)

Additive. The binding contract is `docs/specs/2026-12-08-stage7-8-contract.md` (owner decisions D1 and D6).
**Risaina never processes, collects, holds or moves money, and there is no payment gateway.** A guest pays the
couple's own UPI (their QR or UPI ID) directly, then records a **pledge**. Every pledge starts `pending`. Only the
couple marks it `received` or `rejected` (or back to `pending`); nothing is ever marked received automatically.
Only received pledges raise a goal's collected amount (`confirmedPaise`). Money is integer paise.

Existing routes that change:
- `Celebration` gains `upi: { upiId, payeeName, qrMediaId }` (all `null` until set), and `PATCH /celebrations/:id`
  takes `upi`. **Turning `gifts.money` on now needs a UPI ID or QR: `409 upi_missing`.**
- Deleting a guest keeps their pledges with `guestId: null`.
- `DELETE /celebrations/:id` and `DELETE /me` also delete goals, pledges and the QR (row and storage object).
- `GET /me/export` gains `celebrations[].giftGoals` and `celebrations[].pledges`.

**Privacy (D6).** Public answers carry goal progress only, as the couple's `progressDisplay` allows, counting
received pledges only. They never carry pledge counts, names, amounts, messages, references or pending sums. A
guest sees only their own pledges. The couple (owner and partner) sees everything.

### Shapes

```ts
Celebration.upi {
  upiId: string|null,                   // ^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,64}$
  payeeName: string|null,               // ≤ 80
  qrMediaId: string|null }              // set only by …/upi-qr/complete; GET …/upi-qr gives a signed URL

GiftGoal {                              // the couple's view
  id, celebrationId,
  title: string,                        // 1–120
  description: string|null,             // ≤ 1000
  imageUrl: string|null,                // https:// only; an external link, never downloaded
  targetPaise: number|null,             // ≥ 100
  confirmedPaise: number,               // sum of RECEIVED pledges; only the couple's PATCH moves it
  status: string,                       // 'active' | 'closed' | 'hidden' (tolerate unknown values)
  progressDisplay: string,              // 'amount' | 'percent' | 'none': what guests see
  order, version, createdAt, updatedAt }

PublicGiftGoal { id, title, description, imageUrl,
  targetPaise: number|null,             // null in 'percent' mode: target × percent would reveal the amount
  closed: boolean,                      // true: shown, takes no new pledges
  progress: { confirmedPaise, targetPaise }   // progressDisplay 'amount'
          | { percent }                       // 'percent': integer 0–100, rounded down; null without a target
          | null }                            // 'none'

PublicUpi { upiId: string|null, payeeName: string|null,
  qrUrl: string|null }                  // a 7-day signed GET URL of the couple's QR

PublicPledge { id,
  goalId: string|null, goalTitle: string|null,   // null = General gift
  amountPaise: number,
  status: string,                       // 'pending' | 'received' | 'rejected' | 'withdrawn'
  createdAt }

Pledge {                                // the couple's view; never the manage token, its hash or the idempotency key
  id, celebrationId,
  goalId: string|null,                  // null = General gift
  guestId: string|null,                 // null once the couple deleted the guest
  amountPaise: number,                  // 100 to 10,00,00,000 (₹1 to ₹10,00,000)
  message: string|null,                 // ≤ 500
  guestReference: string|null,          // ≤ 40, e.g. the last digits of the UPI reference
  method: string,                       // 'upi_direct' (later 'gateway')
  status: string, via: string,          // 'personal' | 'public'
  decidedBy: string|null, decidedAt: string|null,  // the couple member who last changed the status
  version: number,                      // 1, +1 per status change
  createdAt, updatedAt }

PledgeGuest { id, name, phone, email, household }
UpiQr { mediaId, url, expiresAt }       // url: a signed GET URL
```

### UPI settings and the money switch

`PATCH /celebrations/:id` takes `upi: { upiId?, payeeName? }`, merged like `gifts` (a field left out keeps its
value; blank or `null` clears it; text is trimmed). `upiId` must match the pattern above and `payeeName` is at most
80 (`400`). `qrMediaId` is not a PATCH field (`400`): use the QR routes.

Money gifts need somewhere to go. When a PATCH turns `gifts.money` on, or changes `upi` while money is on, and the
celebration would have neither a UPI ID nor a QR, it is `409 upi_missing` and nothing changes. Turning money off
and clearing the UPI ID in one PATCH is fine. A site that turned money on before this stage keeps every other edit
working, but its public gifts routes are `404` until it has a UPI ID or QR.

### The UPI QR (owner or partner)

| Method | Path | Body | Success |
|---|---|---|---|
| POST | `/celebrations/:id/upi-qr/upload` | `{ contentType: 'image/png'\|'image/jpeg'\|'image/webp', size }` | `201 { uploadUrl, mediaId, headers, expiresAt }` |
| POST | `/celebrations/:id/upi-qr/complete` | `{ mediaId }` | `200 { celebration, qr: UpiQr }` |
| GET | `/celebrations/:id/upi-qr` | | `200 { qr: UpiQr\|null }` (for the dashboard preview) |
| DELETE | `/celebrations/:id/upi-qr` | | `200 { celebration, qr: null }` |

- **Upload.** Another `contentType` is `415 unsupported_media`; `size` over 2 MB (2,097,152 bytes) is
  `413 payload_too_large`. The client PUTs the file to `uploadUrl` with exactly `headers`. The website does
  this from its own server, so R2 needs no CORS rule (`docs/R2_SETUP.md`). Starting an upload discards an earlier one that was never completed.
- **Complete** checks that the object exists (`409 media_not_ready` when not yet uploaded), is at most 2 MB
  (`413`), is the declared size (`400`) and really is an image of the declared type (magic bytes, `415`). A failed
  check discards the upload. Then `upi.qrMediaId` points at it (celebration `version` + 1) and the previous QR is
  deleted, row and object. Completing the current QR again gives the same answer.
- **Delete** removes the QR, row and object, and clears `qrMediaId` (`version` + 1). With money gifts on and no
  UPI ID it is `409 upi_missing`: the server refuses rather than turning money gifts off behind the couple's
  back. Add a UPI ID or turn money gifts off first. Without a QR it changes nothing.
- Storage: the `celebrationMedia` collection (album `upi_qr`), key `celebrations/{celebrationId}/upi_qr/{mediaId}.{ext}`.

### Public routes (no account)

Every route below sends `Cache-Control: private, no-store` on every answer (`400`, `404`, `409` and `429`
included). They're rate-limited per visitor IP (the `X-Risaina-Client-IP` rule): 30 a minute for pledge and for
withdraw, 120 a minute for each read. **Every one is `404 not_found` unless the site is published, `gifts.money`
is on and the couple has a UPI ID or QR.**

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/public/c/:slug/gifts` | | `200 { upi: PublicUpi, goals: PublicGiftGoal[] }`: active and closed goals in the couple's order, hidden ones left out |
| POST | `/public/gifts/pledge` | `{ slug, goalId?, amountPaise, message?, guestReference?, idempotencyKey, token?, name?, phone?, email?, responseToken?, website? }` | `201 { pledge: PublicPledge, manageToken, responseToken }`; a repeat is `200` |
| GET | `/public/gifts/mine?slug=&manageTokens=a,b&token=&responseToken=` | | `200 { pledges: PublicPledge[] }`, every status, oldest first |
| POST | `/public/gifts/withdraw` | `{ manageToken }` | `200 { pledge: PublicPledge }` (status `withdrawn`) |

**Pledge:**
- The pledge is always created `pending`. The body has no `status` (strict: sending one is `400`).
- `goalId` left out or `null` is a General gift (`goalTitle: null`). A closed goal is `409 goal_closed`; an unknown,
  hidden or other site's goal is `404`.
- `amountPaise` is a whole number from 100 to 100,000,000. `message` ≤ 500 and `guestReference` ≤ 40 are trimmed;
  blank is stored as `null`.
- **Who pledges:** exactly as the registry's reserve. `token` (a personal link) is that guest, `via: 'personal'`,
  and `responseToken` comes back `null`. Otherwise a `responseToken` of this site reuses its guest (shared with
  RSVP and the registry), and without one `name` and `phone` or `email` make a new guest (`source: 'public_rsvp'`)
  and a new `responseToken` comes back. A failed pledge stores nothing, not even the new guest.
- `manageToken` is 32 characters; the server keeps only its SHA-256. Keep it in `localStorage` per site to show
  the status and withdraw.
- **Idempotency.** A repeat of an `idempotencyKey` on the same site returns `200` with the first pledge as it is
  now, `manageToken: null` and `responseToken: null`, and records nothing more (even when the requests race).
- At most 5,000 pledges per site (`409 limit_reached`). Honeypot: a non-empty `website` gets a believable `201`
  and nothing is stored.

**Mine** lists the visitor's own pledges with **every** status (so "Received by the couple ✓" can show): those named
by `manageTokens` (comma-separated, at most 50), and every pledge of the personal-link guest (`token`) and of the
response-token guest (`responseToken`). Unknown, malformed or other sites' tokens add nothing. `400` without `slug`.

**Withdraw** works only while the pledge is `pending`: otherwise `409 pledge_not_pending` with
`details: { status }`. `withdrawn` is final. `404` for an unknown manage token.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | body or query rules above |
| 404 | `not_found` | site unpublished, money gifts off or no UPI, unknown site, goal, personal link or manage token |
| 409 | `goal_closed` | pledging to a closed goal |
| 409 | `pledge_not_pending` | withdrawing a pledge that is no longer pending (`details.status`) |
| 409 | `limit_reached` | 5,000 pledges, or a site at 2,000 guests |
| 429 | `rate_limited` | over the per-IP limit |

### Owner routes

**Access** is the celebrations rule: the owner or the owner's active-couple partner, anyone else `404`, no token
`401`. Writes share the per-user celebration write budget. Pledge lists, the summary and the CSV are sent with
`Cache-Control: private, no-store`.

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/celebrations/:id/gifts/goals` | | `200 { goals: GiftGoal[] }`, hidden ones included, in order |
| POST | `/celebrations/:id/gifts/goals` | `{ title, description?, imageUrl?, targetPaise?, status?, progressDisplay? }` | `201 { goal }` (goes last; `status` default `active`, `progressDisplay` default `amount`) |
| PATCH | `/celebrations/:id/gifts/goals/:goalId` | any of the create fields, `expectedVersion?` | `200 { goal }` |
| DELETE | `/celebrations/:id/gifts/goals/:goalId` | | `204`, only without pledges |
| POST | `/celebrations/:id/gifts/goals/reorder` | `{ goalIds: string[] }` | `200 { goals }` |
| GET | `/celebrations/:id/gifts/pledges?status=&goalId=&cursor=&limit=` | | `200 { items: [{ pledge: Pledge, goal: { id, title }\|null, guest: PledgeGuest\|null }], nextCursor }`, newest first, `limit` 1–200 (default 100) |
| PATCH | `/celebrations/:id/gifts/pledges/:pledgeId` | `{ status: 'received'\|'rejected'\|'pending', expectedVersion? }` | `200 { pledge }` |
| GET | `/celebrations/:id/gifts/summary` | | `200 { confirmedPaise, pendingCount, pendingPaise, receivedCount, rejectedCount, withdrawnCount, perGoal }` |
| GET | `/celebrations/:id/gifts/pledges/export.csv` | | `200 text/csv` |

- **Goals.** At most 50 per celebration (`409 limit_reached`). `confirmedPaise` is never a body field (`400`).
  Hidden goals leave the public page; closed ones stay with `closed: true` and refuse new pledges. A stale
  `expectedVersion` is `409 version_conflict` with `details.goal`. Pledges and reorders don't change `version`.
- **Goal delete** with any pledge (whatever its status, withdrawn included) is `409 has_pledges` with
  `details: { pledges }`: money history is never deleted silently. Close or hide the goal instead.
- **Pledge list** filters: `status` is `pending|received|rejected|withdrawn`; `goalId` is a goal id or `general`
  (General gifts). A bad value or `cursor` is `400`. `guest` is `null` when the couple has deleted the guest since.
- **PATCH pledge is the only way a pledge becomes received.** In one transaction it changes the status (only from
  the status and version it read) and moves the goal's `confirmedPaise`: `+amount` into `received`, `−amount` out of
  it, nothing between `pending` and `rejected`. Racing PATCHes never count twice. The same status again changes
  nothing (`200`, `version` unchanged). A withdrawn pledge is final: `409 pledge_withdrawn`. `status: 'withdrawn'`
  is `400`. A stale `expectedVersion` is `409 version_conflict` with `details.pledge`. The website should remind
  the couple to check their UPI app or bank statement before confirming.
- **Summary:** totals over all pledges (`confirmedPaise` = sum of received; `pendingPaise` = sum of pending).
  `perGoal` lists every goal in order (hidden ones included), each `{ goalId, title, status, targetPaise,
  confirmedPaise, pendingCount, pendingPaise, receivedCount, rejectedCount, withdrawnCount }`, then General gift
  (`goalId`, `title`, `status` and `targetPaise` all `null`).
- **CSV** uses the stage 5 rules (UTF-8 BOM, RFC 4180 quoting, CRLF, cells starting with `= + - @`, tab or CR get a
  leading `'`). `Content-Disposition: attachment; filename="<slug>-money-gifts.csv"`. Oldest first, columns:
  Pledged at (site time zone), Goal (`General gift` when none), Amount (₹) as plain digits with 2 decimals,
  Status (`Waiting for you to confirm`, `Received`, `Not received`, `Withdrawn by the guest`), Guest
  (`Removed guest` once deleted), Household, Phone, Email, UPI reference, Message, Via, Decided by, Decided at.

| Status | `error.code` | When |
|---|---|---|
| 400 | `validation_failed` | body or query rules above; malformed id |
| 401 | `unauthorized` | no or bad token |
| 404 | `not_found` | unknown celebration, goal, pledge or QR upload, or one the caller may not manage |
| 409 | `upi_missing` | money gifts on without a UPI ID or QR (PATCH, DELETE …/upi-qr) |
| 409 | `has_pledges` | deleting a goal that has pledges (`details.pledges`) |
| 409 | `pledge_withdrawn` | changing a withdrawn pledge |
| 409 | `media_not_ready` | completing a QR upload before the PUT |
| 409 | `limit_reached` | the 51st goal |
| 409 | `version_conflict` | stale `expectedVersion` (`details.goal` or `details.pledge`) |
| 413 | `payload_too_large` | a QR over 2 MB |
| 415 | `unsupported_media` | a QR that is not PNG, JPEG or WebP |
| 429 | `rate_limited` | over the per-user celebration write budget |

### Counters, cascades and export

- A goal's `confirmedPaise` is always the sum of its received pledges: it changes only in the couple's PATCH
  transaction. General gifts have no stored counter; the summary sums them.
- A pledge on a goal touches the goal inside its transaction, so a pledge can never land on a goal being closed or
  deleted at the same moment.
- Deleting a guest keeps their pledges (amount, message, reference, status) with `guestId: null`; the name goes.
- Deleting a celebration or the owner's account deletes its goals, pledges and uploads, including the QR object.
- `GET /me/export` adds `giftGoals: GiftGoal[]` (in order) and `pledges: Pledge[]` (oldest first) to each
  `celebrations[]` entry, without manage tokens, their hashes or idempotency keys.

## Privacy enforcement and the couple's overview (stage 9, 2026-12-09)

Additive. Binding contract: `docs/specs/2026-12-09-stage9-contract.md`. Decision D6: contributors are fully
anonymous to other guests (no names, no amounts, no lists), progress shows only after confirmation, and the
couple sees the full history. **This is enforced in the server.**

### `contributorVisibility`

- `Celebration.contributorVisibility` is `'anonymous'`: stored on create and returned on every owner answer
  (`GET /celebrations`, `GET /celebrations/:id`, PATCH, `GET /me/export`). Older sites without the field read as
  `'anonymous'`. It's never on a public page.
- `PATCH /celebrations/:id` accepts `contributorVisibility: 'anonymous'` (which also writes it on an older site and
  bumps `version`). Any other value, `null` included, is `400 validation_failed` and changes nothing.
- It exists so a future option can't be added by accident: a new value needs a deliberate decision and a code change.

### The public surface audit

`backend/test/public-privacy.test.ts` seeds one published site with every feature on (events, guests with
personal links, RSVPs, registry reservations, pledges in every status) and fills every private field with a
sentinel. It then calls **every** route under `/public/*`, listed from the routes Fastify registered, so a new
public route fails the test until it has fixtures. For each answer it checks:
- no other visitor's private data (names, phones, emails, households, notes, RSVP messages and dietary needs,
  reservation notes, pledge messages, references and single amounts, tokens) and no pending sum. A visitor's own
  data appears only on their own personal and "mine" answers. Pages anyone can read carry no private keys at all;
- `Cache-Control`: `public, max-age=60, s-maxage=300` on the site and event pages; `private, no-store` on everything
  personal or a write, errors included;
- every public route has its own rate limit in its route config (at most 120 a minute per IP);
- with a capturing logger at `trace`, no token (personal link, response, manage, invitation code, device), phone or
  email appears in any log line.

One change came from it: `GET /public/invitations/preview` now sends `Cache-Control: private, no-store` on every
answer (it was `no-store`, and only on `200`).

### `GET /celebrations/:id/overview` (owner or partner)

The couple's totals for one site, for the website's Overview tab and the app's site card. Access is the
celebrations rule (anyone else `404`, no token `401`, a malformed id `400`). `Cache-Control: private, no-store`.

```ts
CelebrationOverview {
  site: { status: string, publishedAt: string|null, slug: string, eventsCount: number,
          nextEvent: { title: string, startsAt: string } | null },
  guests: { total: number, people: number, withLink: number, opened: number },
  rsvp: { responded: number, attendingPeople: number, declined: number, maybe: number, noReply: number },
  registry: { enabled: boolean, items: number, totalRequired: number, totalReserved: number,
              totalDelivered: number } | null,
  money: { enabled: boolean, upiReady: boolean, confirmedPaise: number, pendingCount: number,
           pendingPaise: number } | null,
  recent: { type: 'rsvp'|'reservation'|'pledge', at: string, guestName: string|null, summary: string }[],
}
```

- `site.nextEvent`: the earliest event that hasn't ended yet (its `endsAt`, or `startsAt` when there's no
  `endsAt`, is now or later); `null` when every event is over or there are none.
- `guests`: `people` is the sum of `partySizeMax`; `withLink` counts guests with a personal link; `opened` those
  who opened it at least once.
- `rsvp` is across events, a guest counted once per event: each field is `GET …/rsvps/stats` summed over the
  events. `responded` counts answers; `attendingPeople` sums `partySize` over attending answers; `noReply` counts
  invited guests (`eventIds: []` means every event) without an answer.
- `registry` counts every gift, hidden ones included (as `GET …/registry/summary`). `money.confirmedPaise` is the sum
  of received pledges, `pendingCount` and `pendingPaise` the pending ones: `pendingCount > 0` is what the app and
  the website use to say "3 gifts waiting for you to confirm". `money.upiReady` says the couple has a UPI ID or QR.
- A section is `null` when it's switched off **and** unused (no gifts, or no pledges). Switched off with data, it
  shows with `enabled: false`.
- `recent` is the newest 10 across RSVPs (by their latest change), reservations and pledges (by when they were
  made), newest first. `guestName` is `null` once the guest has been deleted. `summary` is one line for the couple:
  `The wedding: attending (2 people)`, `Haldi: not coming`, `Haldi: maybe`, `Reserved 2 × Toaster` (with
  ` (cancelled)` or ` (delivered)`), `₹1,100 to Honeymoon (waiting for you to confirm)` (`received`,
  `not received`, `withdrawn by the guest`; `General gift` when there's no goal). Couple-only: never on a public route.
- Speed: after the events are read (at most 30), one aggregate per collection (guests, RSVPs, registry items,
  pledges) and the three index-backed "newest 10" reads run in parallel, then one small name lookup. New index:
  `rsvps {celebrationId:1, updatedAt:-1}`.

### Push to the couple on a new pledge

When a new pledge is stored (not a repeat of an `idempotencyKey`, not a honeypot), the couple's phones get a
content-free push. **No amount and no name.** The app shows:
"A money gift was recorded on your wedding website. Check your UPI app, then confirm it." and a tap opens its
Wedding website screen.

- FCM data-only, high priority, ttl 1 h, the `test.push` shape:
  `{ type: "wedding.gift", eventId: "wedding-gift-<celebrationId>-<ms>", coupleId: "", seq: "0", pr: "h", celebrationId }`.
  The text is not in the payload; like every push, the data carries only what the app needs to route a tap.
  `eventId` is unique per push (the app's de-duplication key).
- To the owner's phones and the owner's active-couple partner's (an unpaired owner gets it alone). Someone with
  `notificationsEnabled: false` gets nothing. It is sent straight to the phones, not through the couple events
  outbox: it is not couple sync data and both members must be told.
- At most one per celebration per 10 minutes: a pledge claims the window with one conditional update of
  `celebrations.lastGiftPushAt`, so a burst of concurrent pledges sends one push. Later pledges in the window add to
  the overview's `pendingCount` only.
- It runs after the pledge is stored, in the background: a push failure never fails the pledge. Tokens FCM reports
  as gone are removed, and accepted ones get `lastPushSentAt` (delivery health), as for outbox pushes.
- No push for RSVPs or reservations in this stage; their totals are on the overview.

## Photos, invitations and link checks (stage 10, 2026-12-10)

Additive. Binding contract: `docs/specs/2026-12-10-stage10-contract.md`. Free tier only: uploads live in the private
R2 bucket (no CORS; the website's server PUTs every file), external links are stored and never downloaded or
re-hosted, and thumbnails are made in the browser. **Photos on a published site are public to anyone with the link.**

Existing shapes that change:
- `Celebration` gains `cover: { mediaId } | null` (`null`: the template's own artwork; older sites read as `null`).
  `PATCH /celebrations/:id` accepts `cover: null` (back to the template; the cover item is deleted). Any other
  value is `400`: a cover is set only by completing or adding a cover item.
- `CelebrationEvent` gains `invitation: { mode: 'template'|'media', mediaIds: string[] }` (older events read as
  `{ mode: 'template', mediaIds: [] }`). `PATCH …/events/:eventId` accepts `invitation: { mode }`; `mode: 'media'`
  with no ready invitation item is `409 invitation_empty`. `mediaIds` is not a PATCH field: it follows the ready
  invitation items in album order (adding, reordering and deleting items keep it in sync without changing the
  event's `version`).
- `RegistryItem` and `GiftGoal` gain `imageMediaId: string|null`, an uploaded picture. A picture is an upload or
  the external `imageUrl`, never both: completing a picture upload clears `imageUrl`, and a PATCH that sets a
  non-blank `imageUrl` deletes the uploaded picture. Both bump the item's or goal's `version`. Previews of uploaded
  pictures come from `GET …/media?album=registry` (or `goal`), matched by `ownerRef`.
- Public pages gain `cover`, `gallery`, `albumLinks` and each event's `invitation` (below). The public registry and
  gifts pages set `imageUrl` from an uploaded picture (a 7-day signed URL) when there is one.
- Deleting an event deletes its invitation items; deleting a gift or goal deletes its picture; deleting a
  celebration or the owner's account deletes every item, object and thumb, and the site's link checks.

### Shapes

```ts
CelebrationMediaItem {                  // the couple's view ("owner media DTO")
  id, album: string,                    // 'cover'|'gallery'|'invitation'|'album_link'|'registry'|'goal'
  kind: string,                         // 'upload' | 'external'
  type: string,                         // 'image' | 'pdf' (invitations only) | 'link' (a page to open)
  url: string,                          // uploads: a 7-day signed GET URL; external: the link itself
  thumbUrl: string|null,                // a signed GET URL of the thumbnail; null without one (and for external)
  caption: string|null,                 // ≤ 300
  width: number|null, height: number|null,   // from the browser, for layout
  eventId: string|null,                 // invitation items
  ownerRef: string|null,                // the registry item or gift goal
  order: number,                        // position in its album (per event for invitations)
  sizeBytes: number|null,               // uploads: the object plus its thumb; external: null
  linkCheck: { status: string, httpStatus: number|null, checkedAt: string|null } | null,   // external only
  createdAt }

LinkCheckItem {
  url, where: string,                   // 'cover'|'gallery'|'invitation'|'album_link'|'registry'|'goal'|'venue'
  field: string,                        // 'image'|'link'|'product'|'map': what the URL is used as
  label: string,                        // a caption, gift name, goal or event title ("Cover photo", "Photo 3", …)
  status: string, httpStatus: number|null, checkedAt: string|null,
  mediaId: string|null,                 // for media items
  eventId: string|null,                 // for invitations and venues
  ownerRef: string|null }               // for gifts and goals

PublicCover       { url, thumbUrl: string|null, width: number|null, height: number|null }
PublicGalleryItem { id, url, thumbUrl: string|null, caption: string|null, width: number|null, height: number|null }
PublicAlbumLink   { title: string|null, url }          // title is the caption
PublicInvitation  { mode: 'template'|'media',
                    items: { type: 'image'|'pdf'|'link', url, thumbUrl: string|null, caption: string|null,
                             width: number|null, height: number|null }[] }   // 'template': items: []
```

`linkCheck.status` and `LinkCheckItem.status`: `ok`; `broken` (4xx, 5xx, DNS failure or timeout); `not_image` (an
image item whose `content-type` isn't `image/*`, for example a Google Photos page added as a picture); `blocked`
(failed the address rules); `unchecked`. Tolerate unknown values.

### Limits

| Limit | Value | Error |
|---|---|---|
| Gallery items | ≤ 60 per site, uploads and external images together | `409 media_limit` (`details.album`, `details.max`) |
| Album links | ≤ 10 per site | `409 media_limit` |
| Invitation items | ≤ 6 per event | `409 media_limit` |
| Cover | 1: a new cover replaces the old one, whose object is deleted | – |
| Gift and goal pictures | 1 each, replaced the same way | – |
| Uploaded bytes | ≤ 150 MiB (157,286,400) per celebration: ready uploads plus thumbs, and pending uploads while pending | `409 storage_full` (`details.usedBytes`, `details.limitBytes`) |
| Images | `image/jpeg`, `image/png` or `image/webp`, ≤ 3 MiB (3,145,728 bytes) | `415 unsupported_media` / `413 payload_too_large` |
| Thumbnails | the same image types, ≤ 300 KiB (307,200 bytes) | `415` / `413` |
| PDFs | `application/pdf`, ≤ 4 MiB (4,194,304 bytes), invitation album only (elsewhere `415`) | `415` / `413` |

A pending upload stops counting toward the album and byte limits once its upload URL has been expired for 10
minutes; the cleanup worker discards pending uploads (every album) after 24 h, objects included.

### Owner routes (owner or partner; anyone else `404`)

Every write shares the celebrations per-user write budget and bumps `celebration.version` only where it changes a
celebration field (the cover). Answers carrying signed URLs are `Cache-Control: private, no-store`.

| Method | Path | Body | Success |
|---|---|---|---|
| POST | `/celebrations/:id/media/uploads` | `{ album, contentType, size, width?, height?, eventId?, ownerRef?, caption?, thumb?: { contentType, size } }` | `201 { mediaId, uploadUrl, headers, thumbUploadUrl?, thumbHeaders?, expiresAt }` |
| POST | `/celebrations/:id/media/:mediaId/complete` | | `200 CelebrationMediaItem` |
| POST | `/celebrations/:id/media/external` | `{ album, url, type, caption?, eventId?, width?, height? }` | `201 CelebrationMediaItem` |
| GET | `/celebrations/:id/media?album=&eventId=` | | `200 { items: CelebrationMediaItem[], storage: { usedBytes, limitBytes } }` |
| PATCH | `/celebrations/:id/media/:mediaId` | `{ caption? }` | `200 CelebrationMediaItem` |
| PUT | `/celebrations/:id/media/order` | `{ album, eventId?, ids }` | `200 { items: CelebrationMediaItem[] }` |
| DELETE | `/celebrations/:id/media/:mediaId` | | `204` |
| POST | `/celebrations/:id/media/:mediaId/check` | | `200 CelebrationMediaItem` |
| GET | `/celebrations/:id/link-checks` | | `200 { items: LinkCheckItem[] }` |

- **Upload.** `album` is `cover`, `gallery`, `invitation`, `registry` or `goal` (`album_link` and `upi_qr` are
  `400`; the UPI QR keeps its own routes). `invitation` needs `eventId` (an unknown event is `404`); `registry` and
  `goal` need `ownerRef`, the item or goal (`404` when unknown); elsewhere either is `400`. Types and sizes as in
  the table. The row is `pending`. PUT the file to `uploadUrl` and the thumb to `thumbUploadUrl`, each with exactly
  its headers, from the website's server (the bucket has no CORS). Starting a cover, gift or goal upload discards
  an earlier one for the same target that was never completed. Keys: `celebrations/{id}/{album}/{mediaId}.{ext}`
  and `…/{mediaId}.thumb.{ext}`.
- **Complete** checks each object (the file, and the thumb when one was declared): missing is `409 media_not_ready`
  (nothing is discarded; PUT and try again); a size other than declared is `422 upload_mismatch`
  (`details.declared`, `details.actual`); a Content-Type or magic bytes other than declared is `415`. Both failures
  discard the upload, objects included. Then, in one transaction, the item is `ready`, goes last in its album, and
  is attached:
  - `cover`: `celebration.cover = { mediaId }` (`version` + 1); the previous cover item is deleted;
  - `registry` / `goal`: the item's or goal's `imageMediaId`, with `imageUrl` cleared (`version` + 1); its previous
    picture is deleted. When the item or goal was deleted meanwhile: `404`, and the upload is discarded;
  - `invitation`: the event's `invitation.mediaIds`.
  Completing a ready item again answers it again.
- **External.** `url` is `https://` on port 443 with no user name or password, ≤ 2000 (else `400`). `cover` and
  `gallery` take `type: 'image'`; `invitation` takes `image` or `link` (with `eventId`); `album_link` takes `link`.
  Gift and goal pictures by URL stay the item's own `imageUrl` (`album: 'registry'|'goal'` is `400`). The item is
  ready and attached at once (a cover replaces the previous one), `linkCheck.status` starts `unchecked`, and a check
  runs after the answer.
- **List.** Ready items only, by album then order (invitation items by event, then order). `storage` covers the
  whole site.
- **Order.** `album` is `gallery`, `album_link` or `invitation` (which needs `eventId`; elsewhere `eventId` is
  `400`). `ids` must be exactly that album's ready items (that event's), each once: otherwise `400
  validation_failed`. An invitation's `mediaIds` follow.
- **Delete** detaches the item everywhere (a cover goes back to the template with `version` + 1; a gift or goal
  loses its `imageMediaId` with `version` + 1; an invitation's `mediaIds` lose it), then deletes its object and
  thumb. Deleting the last invitation item leaves `mode` as it was; the public event then shows the template.
- **Check** re-checks an external item now (up to 5 s) and answers it with the fresh `linkCheck`. Uploads are `400`.
  At most one per item per minute: `429 rate_limited` with `Retry-After`.
- **Link checks** lists every external link the site uses, for the couple's "Links to fix": media links (cover,
  gallery, invitation, album links, in that order), then gift pictures and product links, goal pictures and venue
  map links. A URL not checked yet is `unchecked` and is checked in the background.

### Link checks (`backend/src/lib/link-check.ts`)

- Only `https:` on port 443, with no credentials. The name is resolved first and **every** answer must be a public
  address: loopback, private, link-local (cloud metadata), CGNAT, multicast, unspecified and other reserved IPv4
  ranges; IPv6 ULA, link-local, site-local and multicast; and IPv4-mapped, NAT64 and 6to4 forms of blocked IPv4
  addresses are refused (`blocked`). The connection goes to the vetted address (a custom `lookup` on
  `https.request`, so a second DNS answer can't swap it), with SNI and Host the original name.
- At most 3 redirects, each re-checked by the same rules; a 5 s deadline for the whole check. A `HEAD`; a `405` or
  `501` is retried once as `GET` with `Range: bytes=0-0`. The socket is destroyed as soon as the headers arrive,
  so the body is never read. User-Agent `RisainaLinkCheck/1.0`; no cookies or referrer. URLs are never logged.
- **When:** after an external item is added, and after a gift, goal or event URL changes (in the background, never
  blocking the answer); again by the cleanup worker, each link at most once per 24 h, at most 25 per tick, 4 at a
  time. The worker also refreshes each site's list of links once a day and removes rows for URLs no longer used.
- **Where:** media items keep `linkCheck` on the row. Gift `imageUrl` and `productUrl`, goal `imageUrl` and venue
  `mapUrl` results live in the `linkChecks` collection, unique `{celebrationId, urlHash}`.
- **Public effect:** an external *picture* (cover, gallery, invitation image, gift or goal `imageUrl`) whose status is
  `broken`, `not_image` or `blocked` is left out of public answers; a cover falls back to the template (`null`).
  Links (album links, invitation pages, product links, maps) always show; only the couple sees the warning.

### Public pages

`GET /public/c/:slug`, `GET /public/c/:slug/:eventSlug` and `GET /public/i/:token` gain, next to `celebration`:

```ts
cover: PublicCover | null,              // null: the template's own artwork
gallery: PublicGalleryItem[],           // in the couple's order
albumLinks: PublicAlbumLink[],          // in the couple's order
```

and each `PublicEvent` gains `invitation: PublicInvitation`: the couple's items in album order when the event's
mode is `media` and at least one item shows, otherwise `{ mode: 'template', items: [] }`. Uploads carry 7-day
signed GET URLs (made per answer, inside the cached page data); `thumbUrl` is `null` without a thumbnail (show
`url`). Nothing private is in them: no storage keys, uploader, sizes or link-check results (the stage 9 audit now
covers every album). `Cache-Control` is unchanged: `public, max-age=60, s-maxage=300` on the site and event pages,
`private, no-store` on the personal page.

### New error codes

`media_limit` (409), `storage_full` (409), `upload_mismatch` (422), `invitation_empty` (409).

## Premium template previews, "Coming soon" (stage 11, 2026-12-10)

Additive. The binding contract is `docs/specs/2026-12-10-stage11-contract.md` (decision D2: one default template;
premium templates are locked previews marked "Coming soon", and the server refuses them). Nothing is sold, and
existing celebrations are untouched. No migration.

### `GET /templates`

Three premium entries join the registry, with the same ids as the website: `heritage`, `garden` and `minimal`.
They have no settings schema.

```json
{ "items": [
  { "id": "classic",  "tier": "free",    "selectable": true,  "comingSoon": false },
  { "id": "heritage", "tier": "premium", "selectable": false, "comingSoon": true },
  { "id": "garden",   "tier": "premium", "selectable": false, "comingSoon": true },
  { "id": "minimal",  "tier": "premium", "selectable": false, "comingSoon": true }
] }
```

### Choosing a template

- `POST /celebrations` now takes an optional `templateId` (default `classic`).
- `POST /celebrations` or `PATCH /celebrations/:id` with a premium `templateId` is
  `409 { error: { code: 'template_coming_soon' } }`. Nothing is stored: the other fields of that PATCH are not
  applied, `version` does not change, and no celebration is created. The check is in the service, so the website
  and the app get the same answer. It comes after the access check (`403`/`404` first).
- An id the registry doesn't know keeps today's answer: `400 validation_failed`.
- A stored `templateId` therefore never becomes premium through the API.

### Reserved slug

`templates` joins the reserved celebration slugs (answered as `409 slug_taken`): the website shows each design's
"Coming soon" preview at `/templates/{id}`.

### New error code

`template_coming_soon` (409).
