# risaina.app (web)

The Risaina website: the marketing home page, the legal pages, sign-in, the couples' dashboard for
wedding websites, and the public celebration pages. Next.js (App Router, TypeScript), hosted on Vercel.
It talks to the existing Fastify API in `../backend` **server to server**; the browser never holds a token.

Architecture and the owner's decisions: `docs/specs/2026-12-05-events-registry.md`.
API contracts: `docs/specs/2026-12-05-stage1-contract.md` (sites and events) and
`docs/specs/2026-12-05-stage2-contract.md` (partners and the app handoff).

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

`NEXT_PUBLIC_*` values are baked in at build time: redeploy after changing them.
No `SESSION_COOKIE_SECRET` is needed (the architecture doc lists one): the cookies hold the API's own
tokens, which the API verifies, and nothing is signed by the website.

## Deploying on Vercel (owner)

Nothing here deploys automatically from this branch. When the owner is ready:

1. Vercel project settings: **Root Directory `web`**, **Framework Preset Next.js**, Node.js 24.x. Build and
   install commands stay default (`npm install`, `next build`).
2. Environment variables (Production and Preview): `RISAINA_API_URL`, `NEXT_PUBLIC_SITE_URL=https://risaina.app`,
   `NEXT_PUBLIC_GOOGLE_CLIENT_ID`.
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
| `/dashboard`, `/dashboard/new`, `/dashboard/[id]`, `/dashboard/[id]/events/new`, `/dashboard/[id]/events/[eventId]` | The signed-in dashboard |
| `/[slug]`, `/[slug]/[eventSlug]` | Public celebration pages (placeholder "classic" layout) |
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

## Tests and manual checks

`npm test` covers the session logic (shared refreshes, the single retry, never rotating while rendering,
clearing on a dead token, keeping the session when the API is down), slug rules, time-zone conversion
(including daylight-saving gaps and overlaps), the event form's conversion and the settings diff, and (stage 2)
the handoff `next` check, join-code normalising, the share links and the accept-error mapping
(`tests/partners.test.ts`).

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
