# risaina.app (web)

The Risaina website: the marketing home page, the legal pages, sign-in, the couples' dashboard for
wedding websites, and the public celebration pages. Next.js (App Router, TypeScript), hosted on Vercel.
It talks to the existing Fastify API in `../backend` **server to server**; the browser never holds a token.

Architecture and the owner's decisions: `docs/specs/2026-12-05-events-registry.md`.
API contracts: `docs/specs/2026-12-05-stage1-contract.md` (sites and events) and
`docs/specs/2026-12-05-stage2-contract.md` (partners and the app handoff) and
`docs/specs/2026-12-06-stage3-contract.md` (invitation pages, guests and personal links).

## Run it locally

You need Node 22 or newer (24 recommended) and the backend.

```sh
# 1. The API (uses backend/.env; ALWAYS point it at a scratch database, never `risaina`)
cd backend
pnpm install
MONGODB_DB=risaina_webdev pnpm dev          # http://localhost:8080

# 2. The website
cd web
npm install
npm run dev                                  # http://localhost:3000
```

With no environment variables the website calls `http://localhost:8080`. To try the refresh logic
quickly, start the API with `ACCESS_TOKEN_TTL_SECONDS=90` (the website refreshes within 60 s of expiry).

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / serve it |
| `npm run lint` | ESLint (Next.js core web vitals + TypeScript rules) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest unit tests (`tests/`) |
| `npm run sync-legal` | Copies `backend/public/legal/*.html` into `public/legal/` (run after editing a legal page, then commit) |

## Environment variables

| Name | Where | Default | Purpose |
|---|---|---|---|
| `RISAINA_API_URL` | server only | `http://localhost:8080` | Base URL of the API (without `/api/v1`). Production: the Render URL. |
| `NEXT_PUBLIC_SITE_URL` | build time | `https://risaina.app` | The public origin: canonical URLs, Open Graph, the links shown in the dashboard, and the allowed `Origin` for sign-in requests. |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | build time | unset | The "Risaina Server" OAuth web client id. When unset, the Google button is hidden. It must be one of the API's `GOOGLE_CLIENT_IDS`. |
| `WEB_PROXY_SECRET` | server only, **secret** | unset | The same random value (at least 32 characters) as `WEB_PROXY_SECRET` on Render. When set, every API call also sends `X-Risaina-Client-IP` and `X-Risaina-Proxy: <secret>`, so the API trusts the visitor IP for its per-IP rate limits only when it comes from this website. Never prefix it with `NEXT_PUBLIC_`: it lives in a `server-only` module and never reaches the browser. |

`PUBLIC_SITE_URL` (where personal invitation links point, default `https://risaina.app`) is an **API**
variable: set it on Render, not here.

`NEXT_PUBLIC_*` values are baked in at build time: redeploy after changing them.
No `SESSION_COOKIE_SECRET` is needed (the architecture doc lists one): the cookies hold the API's own
tokens, which the API verifies, and nothing is signed by the website.

## Deploying on Vercel (owner)

Nothing here deploys automatically from this branch. When the owner is ready:

1. Vercel project settings: **Root Directory `web`**, **Framework Preset Next.js**, Node.js 24.x. Build and
   install commands stay default (`npm install`, `next build`).
2. Environment variables (Production and Preview): `RISAINA_API_URL`, `NEXT_PUBLIC_SITE_URL=https://risaina.app`,
   `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, and (stage 3, free) `WEB_PROXY_SECRET`. Make the secret once, for example with
   `openssl rand -base64 48`, and paste the same value into Render (API) → Environment → `WEB_PROXY_SECRET` and
   Vercel → Settings → Environment Variables → `WEB_PROXY_SECRET` (mark it Sensitive). Set it on both, or on
   neither; redeploy both afterwards.
3. Domains: `risaina.app` (and `www.risaina.app`, which `next.config.ts` redirects to the apex).
4. The old static draft in `../website/` is replaced by this app; delete it once this is live.

### Google sign-in (owner, one time, free)

Google Cloud Console → APIs & Services → Credentials → OAuth client **"Risaina Server"** (web) →
**Authorised JavaScript origins**: add `https://risaina.app` (and `http://localhost:3000` for development).
No redirect URI is needed: the button uses the popup flow and posts the ID token to `/api/session/google`.

## How it works

### Routes

| Path | What |
|---|---|
| `/` | Marketing home (from the static draft) with the "Create your wedding website" section |
| `/privacy`, `/terms`, `/delete-account` | Static HTML in `public/legal/`, reached through rewrites in `next.config.ts` |
| `/.well-known/assetlinks.json`, `/robots.txt`, `/sitemap.xml`, icons | Android App Links and metadata |
| `/signin`, `/signup` | Email and password (and Google when configured) |
| `/dashboard`, `/dashboard/new`, `/dashboard/[id]`, `/dashboard/[id]/guests`, `/dashboard/[id]/design`, `/dashboard/[id]/events/new`, `/dashboard/[id]/events/[eventId]` | The signed-in dashboard (files under `app/dashboard/(manage)/`, which holds its header and footer) |
| `/dashboard/[id]/preview` | The owner's full-page preview of the invitation, drafts included (owner or partner only, `noindex`, never cached) |
| `/[slug]`, `/[slug]/[eventSlug]` | Public celebration pages (placeholder "classic" template), each with an `opengraph-image` |
| `/[slug]/[eventSlug]/calendar.ics` | "Add to calendar" download for one event |
| `/i/[token]` | A guest's personal invitation (never cached, not indexed, no referrer) |
| `/join/[code]` | Partner invite link: who invited you, then sign up / sign in (and back), then Accept |
| `/auth/handoff?code=…&next=/dashboard/…` | The app opens the dashboard already signed in (route handler) |
| `/api/session/{signup,signin,google,signout,refresh}` | Session route handlers |

Static routes always win over `/[slug]`. The reserved slugs from the contract live in one constant,
`RESERVED_SLUGS` in `src/lib/slug.ts`; the public route returns 404 for them without calling the API, and
the forms flag them as you type.

### Sessions

- `/api/session/*` call the API and store the tokens in **httpOnly** cookies: `rs_at` (access, 15 min),
  `rs_rt` (refresh), plus `rs_did`, a random per-browser device id sent with refresh and logout.
  `Secure` in production, `SameSite=Lax`, `path=/`.
- Refresh tokens are **single use**; re-presenting a rotated one revokes the whole session. So:
  - `src/proxy.ts` refreshes **before** a signed-in page renders when the access token is missing or
    expires within 60 s, and forwards the new cookies to the render and the browser.
  - `src/lib/session/refresh.ts` shares one in-flight refresh per refresh token, and answers a request that
    still carries the just-rotated token from memory for 20 s (the browser may send it before it has
    stored the new cookie). Across separate serverless instances, the API's own 60-second same-device
    grace is the safety net.
  - `apiFetch` (server components) never rotates tokens, because a render can't store cookies. On a 401 it
    sends the browser through `/api/session/refresh`, which can, and straight back.
  - `actionFetch` (server actions, route handlers) refreshes once and retries once.
- CSRF: the session route handlers require an `Origin` header that matches the site; server actions get the
  same check from Next.js.
- The visitor's IP goes to the API as `X-Forwarded-For`, so the API's per-IP rate limits (10 sign-ins per
  15 minutes) apply per person rather than per Vercel server. The API trusts the proxy in production.

### Partners (stage 2)

Contract: `docs/specs/2026-12-05-stage2-contract.md`. Pairing is the app's own couple pairing, so pairing on the
website pairs the two accounts in the app too, and the partner can then manage the owner's sites.

- **Partner card** (`components/dashboard/PartnerCard.tsx`, loaded by `PartnerSection`), on `/dashboard` and on
  every celebration. "Invite your partner" calls `POST /invitations` through a server action and shows
  `risaina.app/join/{code}` with Copy, WhatsApp (`https://wa.me/?text=…`) and the phone's share sheet
  (`navigator.share`, only where the browser has it), the expiry and "Cancel invite". The API shows a code only
  once, so after a reload the card says "Invite sent · expires …" with "Make a new link" (which revokes the old
  one). Paired: "{name} can manage your wedding sites with you" and "To unlink, use Settings in the Risaina app".
  There is no unlink on the web, because unlinking deletes the couple's chat data in the app.
- The partner's sites show "Shared by {name}" (the name comes from `GET /me`).
- **`/join/[code]`** calls `GET /public/invitations/preview` server-side (no cache) and shows "{name} invited you to
  plan together", or "This link has expired or was used" for anything else (also for a malformed code, without
  asking the API). Signed out: "Create your account" / "I already have an account" with `next=/join/{code}`, so
  the person comes straight back. Signed in and unpaired: "Accept" (a server action) → `/dashboard?paired=1`
  ("You're now paired with {name}"). Already paired: explained before any button. Accept errors (own invite,
  already paired, inviter already paired, expired, used, too many attempts, server asleep) are mapped in
  `lib/join.ts`. `proxy.ts` also runs for `/join/*`, so the session is fresh before the page renders. The page
  sends no referrer (the code is in its address) and is not indexed.
- **`/auth/handoff`** (route handler): the app gets a one-minute single-use code from `POST /auth/web-handoff` and
  opens this URL. The handler exchanges it server to server (`POST /auth/web-handoff/exchange`, with this
  browser's `rs_did`), sets the usual httpOnly cookies and redirects (303) to `next`. `next` must be a same-site
  path under `/dashboard` (`safeHandoffNext` in `lib/handoff.ts`: no other origins, `//`, backslashes, control
  characters or `..` that climbs out); anything else goes to `/dashboard`. An expired or used code lands on
  `/signin?handoff=expired` with an explanation. The response is `no-store` with `Referrer-Policy: no-referrer`.
  It's a top-level navigation from another app, so there's no Origin header to check: the 256-bit, 60-second,
  single-use code is the proof. A session the browser already had is replaced, not signed out on the API (the
  API's logout also stops live location sharing).
- Mutations (create, cancel, accept) are server actions, which get Next.js's Origin check.

### Caching

The app uses Next.js's classic caching model (`cacheComponents` is off). Public pages are ISR:
`revalidate = 300` and the API reads are tagged per celebration; dashboard actions call `updateTag` and
`revalidatePath`, so a publish, unpublish or edit shows to guests on their next visit. Guests are served
from Vercel's cache even while the free Render API sleeps. The dashboard renders per request. Moving to Cache
Components (the default in the next major Next.js) is a later, separate change.

### Time zones

Each celebration has an IANA time zone. Event times are typed as wall-clock date and time in that zone and
stored as ISO instants (`src/lib/time.ts`, Intl only). Guests see the same wall-clock times wherever they are.
An end time earlier than the start means the next day (a Sangeet past midnight).

Zones show with friendly names ("India time (GMT+5:30)", or the city for less common zones). Browsers and
ICU still report old names such as `Asia/Calcutta`; `canonicalTimeZone` maps them to today's names, the
select offers only current names, and saving sends the current name (a site still stored under an old name
is upgraded with its next save).

### Invitation pages and personal links (stage 3)

Contract: `docs/specs/2026-12-06-stage3-contract.md`.

- **InvitationView** (`lib/invitation.ts`) is everything a template needs, already formatted: names, story,
  events with date and time labels in the celebration's zone, map link, schedule, dress code, calendar links,
  countdown target, share text, and for personal links the greeting and party size. Templates
  (`src/templates/`) render only that object, so stage 4 can replace the placeholder "classic" template
  without touching data or logic (D3).
- **Public pages** add a share bar (Copy, WhatsApp, the phone's share sheet, and a QR code drawn on the device
  by `qrcode-generator`, no network service), an `opengraph-image` card per page (names and date; drawn with
  next/og's bundled font, so names in non-Latin scripts may not render on the card), "Add to calendar"
  (`calendar.ics`, UTC times, RFC 5545 escaping and folding) plus a Google Calendar link, a map link (the
  couple's, or a map search for the venue's address) and a countdown that the browser fills in after
  hydration. Nothing published → "This invitation isn't available" with status 404 (`[slug]/not-found.tsx`).
- **`/i/[token]`** calls `GET /public/i/:token` on every visit (no cache), which records the open. The page's
  metadata is the same for everyone (no names), it is `noindex`, and `next.config.ts` sends
  `Referrer-Policy: no-referrer`, `X-Robots-Tag` and `Cache-Control: private, no-store` for `/i/*`. Chat apps
  fetching a link preview (WhatsApp, iMessage, Telegram, Slack and similar, by user agent) get a nameless
  page without asking the API, so pasting a link into a chat doesn't count as the guest opening it. The token
  is never logged.
- **Dashboard → Guests** (`/dashboard/[id]/guests`): the list (server-side search on name or household,
  "Show more" by cursor), add/edit/delete, and personal links. A new link's URL comes back only once, so it is
  shown once with Copy and WhatsApp; later the row says "Link created · New link to copy it again". The
  personal links switch moved here from the settings form. When it is off, no new links are offered and sent
  links pause; a link made while the site is a draft starts working when it is published.
- **Real visitor IP:** with `WEB_PROXY_SECRET` set, `lib/server/proxy-headers.ts` (server-only) adds
  `X-Risaina-Client-IP` and `X-Risaina-Proxy` to every API call; `X-Forwarded-For` is still sent.

### Templates and Design (stage 4)
- **Registry** (`src/templates/registry.ts`): each template folder has a `manifest.ts` (id, name, `tier`,
  description, `defaults`, a Zod `settingsSchema` matching the server's, and the Design controls) and its
  component; `index.tsx` maps an id to the component and falls back to the default (`classic`) for unknown ids.
  `resolveSettings(templateId, raw)` merges stored settings over the defaults key by key, drops values the
  template doesn't accept and unknown keys, and never throws. `InvitationView.settings` holds the result.
- **Classic** is still a placeholder (decision D3): six light accent palettes (`classic/palettes.ts`, WCAG AA
  checked by `tests/templates.test.ts`), a serif or sans heading style (the site's Fraunces and Inter), the
  countdown and schedule switches, print CSS and reduced motion. Its styles live in the template folder only.
  Swapping in the real design means replacing `src/templates/classic/` and keeping the id and settings keys.
- **Templates stay client-renderable** (no server-only imports): Dashboard → Design renders the same
  component in the browser as a live preview, with the site's real InvitationView and the unsaved settings.
  "Save design" sends `PATCH {templateId, templateSettings, expectedVersion}` (server action `updateDesign`).
- **Preview** (`/dashboard/[id]/preview`) reads `GET /celebrations/:id`, maps it through the guest-safe shapes
  (`lib/preview.ts`) into the same InvitationView, and renders it under a "Preview" banner. In a preview the
  event titles don't link to public pages (a draft has none) and "Add to calendar" is a `data:` file.

## Tests and manual checks

`npm test` covers the session logic (shared refreshes, the single retry, never rotating while rendering,
clearing on a dead token, keeping the session when the API is down), slug rules, time-zone conversion
(including daylight-saving gaps and overlaps), the event form's conversion and the settings diff, and (stage 2)
the handoff `next` check, join-code normalising, the share links and the accept-error mapping
(`tests/partners.test.ts`). Stage 3 adds the InvitationView mapping, share messages, QR sanity, countdown
and "opened" wording and preview-bot detection (`tests/invitation.test.ts`), the `.ics` file and Google
Calendar link (`tests/calendar.test.ts`), friendly zone names and alias saving (`tests/zones.test.ts`), the
proxy headers with the secret set and unset (`tests/proxy-headers.test.ts`), and the guest form, link
status and error mapping (`tests/guests.test.ts`). Stage 4 adds the registry, `resolveSettings`, manifest and
server agreement, palette contrast and template rendering (`tests/templates.test.ts`), and the Design state,
the owner-data adapter and the preview page's access (`tests/design.test.ts`).

Before a release, check by hand against a local API (about 10 minutes):

1. `/`, `/privacy`, `/terms`, `/delete-account`, `/.well-known/assetlinks.json` load; `/dashboard` while signed
   out redirects to `/signin?next=%2Fdashboard`.
2. Sign up (a password under 10 characters is refused) → you land on `/dashboard/new`.
3. Type the names: the title becomes "Aanya & Kabir" and the address is checked as you type; `dashboard` is
   refused as reserved. Create.
4. Publish with no events → the "add at least one event" explanation. Add a Haldi with schedule rows and a
   Sangeet ending at 01:00 ("Ends the next day"). Reorder with the arrows; reload and the order stays.
5. Publish → open the public link; both events show with times in the celebration's zone; the address field
   is read-only while published.
6. Open the overview in two tabs, save a change in one, then save a different field in the other → the
   conflict message, the other tab's change merged in, your edit kept; save again.
7. With `ACCESS_TOKEN_TTL_SECONDS=90`, wait 35 s and open several dashboard tabs at once → all load signed in
   and the API log shows no "refresh token reuse".
8. Unpublish → the public link is a 404. Delete an event; delete the celebration (type the address).
9. Sign out → home; `/dashboard` redirects to sign-in. Check a few pages at 390 px wide, in light and dark.

Partners (stage 2, about 5 minutes, two browsers or a private window):

10. As A, on a celebration: "Invite your partner" → the link, Copy, WhatsApp and (on a phone) Share; the expiry.
    Reload → "Invite sent · expires …" with "Make a new link"; the code is not shown again.
11. As B (signed out) open the link → "A invited you…" → "Create your account" → back on the join page → Accept →
    "You're now paired with A"; A's site says "Shared by A" and B can edit it. Open the link again → "expired or was
    used". A's card now says "B can manage your wedding sites with you" and points to the app for unlinking.
12. Handoff: with A's access token, `curl -X POST $API/api/v1/auth/web-handoff -H "authorization: Bearer …"
    -H 'content-type: application/json' -d '{}'`, then open `/auth/handoff?code=…&next=/dashboard` in a fresh
    private window → signed in on the dashboard. The same URL again → sign-in with "expired or already used".

Invitations and guests (stage 3, about 10 minutes, a phone helps):

13. Settings: the time zone reads "India time (GMT+5:30)"; on a phone the "Save changes" bar no longer sits over
    the first field.
14. Published site → Copy, WhatsApp (the message and link are prefilled), Share… on a phone, QR code (scan it
    with another phone). Paste the link into WhatsApp: the card shows the names and the date.
15. "Add to calendar" on an event → the file opens in the phone's calendar at the right time; "Google
    Calendar" opens prefilled. The countdown shows under the names.
16. Guests → turn personal links on → add "Rohan", up to 3 guests, only the Wedding → Create link → Copy →
    open it in a private window: "Dear Rohan", only the Wedding, "for up to 3 guests", RSVP coming soon. Back on
    the dashboard after a reload: "Link created · Opened just now · New link to copy it again".
17. New link → confirm → the old link shows "This invitation isn't available" (404); the new one works.
    Turn personal links off → the link is a 404; on again → it works. Remove link → 404.
18. Edit a guest in two tabs → the second save explains the conflict and shows the latest details.
19. Check `/dashboard/{id}/guests` and a public page at 360 px wide: no sideways scrolling.
