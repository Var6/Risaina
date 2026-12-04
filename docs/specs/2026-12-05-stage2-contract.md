# Stage 2 contract: partners on the website and in the app

Pairing reuses the app's existing couple pairing (decision D4). The routes `POST /invitations`,
`GET /invitations/current`, `DELETE /invitations/:id` and `POST /invitations/accept` stay exactly as they are.
Their codes are 10 characters, single use, last 24 hours, and accept is rate-limited.
A partner invite link is `https://risaina.app/join/{code}`.

## New server routes (all under `/api/v1`; additive)
| Method & path | Auth | Body | Response |
|---|---|---|---|
| GET `/public/invitations/preview?code=` | none, rate-limited per IP (20/min) | – | `200 {inviterName, expiresAt}` for an open, unexpired code whose inviter is still unpaired. Otherwise `404 not_found` (expired, used, revoked or unknown all look the same, so codes can't be probed). The code is normalised like accept does (case, dashes and spaces ignored). |
| POST `/auth/web-handoff` | signed in | `{}` | `201 {code, expiresAt}`: a random single-use code (≥ 32 bytes, base64url) valid for 60 s, stored only as a hash. At most 5 open codes per user. |
| POST `/auth/web-handoff/exchange` | none, rate-limited per IP | `{code, deviceId?}` | `200 {user, tokens}` (the same shape as `/auth/login`). Creates a new session for the web, consumes the code atomically, and fails with `400 invalid_code` when the code is unknown, used or expired. |

- Handoff codes live in a new collection `webHandoffs` (`userId`, `codeHash` unique, `expiresAt` with a TTL index, `usedAt`).
- Account deletion and sign-out-everywhere delete them.
- Nothing about the user's existing app session changes.

## Website
- **Dashboard "Partner" card** (on every celebration, and as a section of `/dashboard`):
  - Not paired: "Invite your partner" creates a code (`POST /invitations`), shows the link `risaina.app/join/{code}`
    with Copy, WhatsApp (`https://wa.me/?text=…`) and the phone's share sheet, shows when it expires, and offers
    "Cancel invite" (`DELETE /invitations/:id`). The current open invite comes from `GET /invitations/current`;
    the server never returns the code again, so the card says "Invite sent · expires …" with "Make a new link".
  - Paired: "{Partner} can manage your wedding sites with you." There's no unlink on the web, because unlinking
    deletes a couple's chat data in the app: "To unlink, use Settings in the Risaina app."
  - The partner's own sites appear in the list with "Shared by {name}".
- **`/join/{code}`:**
  - The page shows the preview ("Aanya invited you to plan together on Risaina") or a friendly "This link has expired or was used".
  - Signed out: "Create your account" or "I already have an account", with `next=/join/{code}`. After signing in the
    person comes back here.
  - Signed in: an "Accept" button (`POST /invitations/accept`) leads to `/dashboard` with "You're now paired with {name}".
  - Mapped errors: own invite, already paired, inviter already paired, expired, too many attempts.
  - It also says: "Have the Risaina app? Open this link on your phone." (Android opens the app through App Links.)
- **`/auth/handoff?code=…&next=/dashboard/…`:** a route handler exchanges the code server-side, sets the session cookies,
  and redirects to `next`, which must be a same-site path starting with `/dashboard`.

## Android app (shipped in the next app build; website first)
- **App Links:** an intent filter with `android:autoVerify="true"` for `https://risaina.app/join/*`, served by
  `assetlinks.json` (already in `web/public/.well-known/`).
  - Opening the link signed in and unpaired goes to the pairing screen with the code filled in, ready to Join.
  - Signed out: the code is kept through sign-in or sign-up, then the same screen opens.
  - Already paired: a message, with no action.
- **The existing pairing screen** also shares the code as a link (`risaina.app/join/{code}`), so a website user can open it.
- **New "Wedding website" screen** (Settings → "Wedding website"; it doesn't touch the uncluttered Home):
  - Lists the sites from `GET /celebrations` (title, status, public link with Copy and Share) and has a "Create a wedding website" form (names, title).
  - "Open dashboard" calls `POST /auth/web-handoff`, then opens `https://risaina.app/auth/handoff?code=…&next=/dashboard/{id}`
    in the browser (a Custom Tab if the dependency exists, otherwise `ACTION_VIEW`), so the person lands signed in.
  - Before a site exists, a short explanation; an error state when the server is too old (404).
- No Room changes. The screen reads live from the server (small data) and caches nothing.
