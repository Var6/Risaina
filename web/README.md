# risaina.app (web)

The Risaina website: the marketing home page, the legal pages, sign-in, the couples' dashboard for
wedding websites, and the public celebration pages. Next.js (App Router, TypeScript), hosted on Vercel.
It talks to the existing Fastify API in `../backend` **server to server**; the browser never holds a token.

Architecture and the owner's decisions: `docs/specs/2026-12-05-events-registry.md`.
API contracts: `docs/specs/2026-12-05-stage1-contract.md` (sites and events) and
`docs/specs/2026-12-05-stage2-contract.md` (partners and the app handoff) and
`docs/specs/2026-12-06-stage3-contract.md` (invitation pages, guests and personal links) and
`docs/specs/2026-12-07-stage5-contract.md` (guests and RSVP) and
`docs/specs/2026-12-08-stage6-contract.md` (the gift registry) and
`docs/specs/2026-12-08-stage7-8-contract.md` (money gifts by UPI, pledges and the couple's confirmation) and
`docs/specs/2026-12-09-stage9-contract.md` (the couple's overview).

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
| `/dashboard`, `/dashboard/new`, `/dashboard/[id]`, `/dashboard/[id]/guests`, `/dashboard/[id]/rsvps`, `/dashboard/[id]/registry`, `/dashboard/[id]/gifts`, `/dashboard/[id]/design`, `/dashboard/[id]/events/new`, `/dashboard/[id]/events/[eventId]` | The signed-in dashboard (files under `app/dashboard/(manage)/`, which holds its header and footer) |
| `/dashboard/[id]/preview` | The owner's full-page preview of the invitation, drafts included (owner or partner only, `noindex`, never cached) |
| `/templates/[id]` | A premium design's "Coming soon" sample page (stage 11): made-up couple, built once (SSG), `noindex`; only `heritage`, `garden`, `minimal`, anything else 404 |
| `/[slug]`, `/[slug]/[eventSlug]` | Public celebration pages (placeholder "classic" template), each with an `opengraph-image` |
| `/[slug]/[eventSlug]/calendar.ics` | "Add to calendar" download for one event |
| `/i/[token]` | A guest's personal invitation (never cached, not indexed, no referrer) |
| `/join/[code]` | Partner invite link: who invited you, then sign up / sign in (and back), then Accept |
| `/auth/handoff?code=…&next=/dashboard/…` | The app opens the dashboard already signed in (route handler) |
| `/api/session/{signup,signin,google,signout,refresh}` | Session route handlers |
| `/api/rsvp`, `/api/rsvp/personal`, `/api/rsvp/mine` | Guests' RSVP replies, passed on to the API with the visitor's IP (stage 5) |
| `/[slug]/registry` | The public gift registry (ISR shell; the items load live) (stage 6) |
| `/api/registry/items`, `/api/registry/reserve`, `/api/registry/mine`, `/api/registry/cancel` | The registry's live list, reservations and cancelling, passed on to the API with the visitor's IP (stage 6) |
| `/[slug]/gifts` | Money gifts by UPI (ISR shell; the UPI details and goals load live) (stages 7–8) |
| `/api/gifts/goals`, `/api/gifts/pledge`, `/api/gifts/mine`, `/api/gifts/withdraw` | Money gifts' live data, pledges, "Your gifts" and withdrawing, passed on to the API with the visitor's IP (stages 7–8) |
| `/dashboard/[id]/rsvps/export.csv` | Streams the API's RSVP spreadsheet with the session cookie (stage 5) |
| `/dashboard/[id]/gifts/export.csv` | Streams the API's money gifts spreadsheet the same way (stages 7–8) |
| `/dashboard/[id]/gifts/upi-qr` | POST: the couple's QR picture, passed on to storage server to server (stages 7–8) |
| `/guest-list-template.csv` | The empty guest list template for the import |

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
- **Premium designs, "Coming soon"** (stage 11, decision D2; contract `docs/specs/2026-12-10-stage11-contract.md`):
  `heritage`, `garden` and `minimal` have a manifest (`tier: 'premium'`, no settings) and a preview-only component
  in their folder, mapped in `templates/previews.tsx`, never in `index.tsx`. `getManifest()` resolves only free
  templates, so a stored premium id renders classic; `selectableTemplates()` returns free ones only. Dashboard →
  Design shows them as locked cards (a disabled radio, a "Coming soon" badge and a "Preview" link to
  `/templates/{id}`), `setTemplate()` and `updateDesign` refuse them, and the server answers a premium id with
  `409 template_coming_soon`. The sample page renders `templates/sample.ts` (made-up couple, fixed dates), never API
  data. All artwork is inline SVG and CSS. Nothing is sold: no prices, upgrades or sign-up lists.

### Guests and RSVP (stage 5)

Contract: `docs/specs/2026-12-07-stage5-contract.md`; API: `docs/API.md` "Guests and RSVP".

- **The RSVP form** (`components/public/rsvp/RsvpSection.tsx`, logic in `lib/rsvp.ts`) is part of the template
  system as a slot: `InvitationView.rsvp` (events with `rsvpOpen`, gift flags, the party-size cap, and on a personal
  link the guest's name, earlier answers and token) is null when nothing takes replies, and the template places
  `<RsvpSection rsvp={view.rsvp} />` where it suits its design (classic: after the events, `id="rsvp"`). It follows
  the template's palette variables, plus `--rsvp-heading-font`, `--rsvp-radius` and `--rsvp-surface`, which a
  template sets on its slot. In a preview it shows but can't send.
- Public link: name, a phone or email (the API needs one on every reply, changes included), and per event
  Attending / Maybe / Can't make it, how many (up to 10), and "Planning a gift?" only when the couple turned on
  registry or money gifts (those options only for what is on). One message and one dietary note go with every
  answer. A visually hidden, `aria-hidden` honeypot `website` (tabIndex −1, autocomplete off) is passed through.
- After sending: "Thank you, {name}!", the summary and "Change my reply". The response token is kept in
  `localStorage` under `risaina:rsvp:{slug}` through a wrapper that never throws (private windows, blocked or full
  storage); the returned token always replaces it. On load, `/api/rsvp/mine` (POST, so the token is never in a
  website URL) shows the earlier reply; a 404 forgets the token.
- After 3 s the button says "Sending… the first reply can take up to a minute". A network failure (or the API being
  unreachable) is retried once with the same body and token. `409 rsvp_closed` marks those events closed (the API
  stores nothing, so the rest is sent again). Deadlines are also checked in the browser after hydration, so a
  cached page closes on time. Errors are listed in a focused summary; success moves focus to the thank-you.
- Public pages stay ISR: only the client form talks to the route handlers, which check Origin and shape (Zod),
  call the API with `X-Forwarded-For` and the proxy headers, return `private, no-store`, and pass back only error
  codes, closed event slugs and field paths.
- **Personal page:** the same form, no name or contact fields, only their events, counts capped at
  `partySizeMax`, their answers from `GET /public/i/:token`. Still dynamic and `no-store`; the token is sent in the
  POST body and never stored or logged.
- **Dashboard → RSVPs:** counts per event, every reply (newest first) filtered by event and answer with Show more,
  "Possible duplicate of {name}", Record an answer / Change answer (PUT, limited to the guest's events and party
  size), Delete with a confirmation, Export CSV (a link to the route handler; the browser never builds a CSV).
  "No reply yet" is worked out from the guest list (loaded once, slim, at most 2,000) and the replies. A reminder
  needs the guest's personal link, which the API shows once, so the row says "Make a new link in Guests" or makes
  one there after a confirmation, then offers Remind on WhatsApp.
- **Guests → Import from a spreadsheet:** CSV via `lib/csv.ts` (RFC 4180, BOM, quoted line breaks, CRLF/LF/CR,
  semicolon or tab files) and .xlsx via `read-excel-file` (MIT), loaded with `import()` only when an .xlsx is
  picked (about 24 kB gzipped). Columns are guessed from English, Hinglish and Hindi headers (`lib/guest-import.ts`)
  and can be changed; rows the API would refuse are listed with their sheet row; the API's dry run previews created,
  skipped (with its reasons) and duplicates; Import runs in batches of 500 with progress and resumes from a failed
  batch. Limits: 2 MB, 2,000 rows.
- **Event form:** "Let guests reply online (RSVP)" and the optional last day to reply, in the celebration's zone.

### Gift registry (stage 6)

Contract: `docs/specs/2026-12-08-stage6-contract.md`; API: `docs/API.md` "Gift registry with reservation locking".

- **Prices** are typed in rupees and stored as whole paise (`lib/money.ts`: string arithmetic, no floating point);
  guests read them with Indian grouping ("₹1,25,000", paise only when there are some).
- **The public page** `/{slug}/registry` is part of the template system: `InvitationView.registry` (null unless
  `gifts.physical` is on) and mode `'registry'`. The template places `<RegistrySection registry={view.registry} />`
  on the registry page and a "Gift registry" link (`<RegistryLink>`, its look set by the template) on the site and
  personal pages. The section follows the palette plus `--registry-heading-font`, `--registry-radius` and
  `--registry-surface`. The page shell is ISR; the items load live from `/api/registry/items` (never cached).
- **Cards:** the couple's external picture as a plain `<img>` (`referrerPolicy="no-referrer"`, lazy, alt text, a
  neutral tile when it is missing or fails), name, description, price, "2 of 4 still needed" / "Reserved", and
  "View in shop" (`noopener noreferrer nofollow`). Guests never see who reserved or how many each took (D6).
- **"I'll get this"** opens a form inside the card (focus moves into it; Escape or "Never mind" closes it):
  quantity only when more than one can be taken (at most what is left and 5 each, less what this guest holds),
  name and phone or email (not on the personal path), an optional note and the honeypot. Each form gets an
  `idempotencyKey` (`crypto.randomUUID`, or one built from `getRandomValues` on plain http); the single retry
  sends the very same body, and the key is kept after a lost answer, renewed after a clear "no". Success says
  "Reserved for you" (focused, and announced in a live region) with "Cancel my reservation" (confirmed first).
  `409 not_enough_left` reads "Someone just reserved this. {n} left." and the list refreshes after every change.
- **This browser:** manage tokens per site in `localStorage` (`risaina:registry:{slug}`, with the reservation id),
  through the same never-throwing wrapper as the RSVP token. The RSVP response token (`risaina:rsvp:{slug}`) is
  shared both ways, so RSVP and the registry are one guest. "Your reservations" comes from `mine` (POSTed to the
  route handler, so no token is in a website URL); ones made elsewhere say to ask the couple to cancel them.
- **Personal path:** the personal page's registry link is the plain `/{slug}/registry`. Clicking it puts the link's
  token and the guest's name in this tab's `sessionStorage` (`risaina:registry-personal:{slug}`), never
  `localStorage` or a URL; the registry then reserves as that guest without asking who they are ("Not Rohan?"
  forgets it). A link that stops working falls back to the public form.
- **Dashboard → Registry:** the `gifts.physical` switch with a plain explanation (moved here from Settings, which
  now points to this tab; since stages 7–8 Settings never sends `gifts`, so it can't undo this one), the totals, and the
  gifts: add, edit (price in rupees, picture link with a live preview, shop link, quantity never below what is
  reserved, hide), delete (with reservations, a second confirmation says they will be cancelled, then `force`),
  move up/down, hide or show. Each gift's reservations open on demand with the guest's name, family and contact,
  the note, "Mark delivered" and "Cancel reservation" (confirmed first). Version conflicts load the latest.

### Money gifts by UPI (stages 7–8)

Contract: `docs/specs/2026-12-08-stage7-8-contract.md`; API: `docs/API.md` "Money gifts by UPI".

**Risaina never handles money (D1).** Guests pay the couple's own UPI from their own app, then record a *pledge*,
which shows "Waiting for {couple} to confirm" until the couple marks it received. Nothing on the website says a
payment happened or succeeded; only the couple's confirmation turns a pledge into "Received by {couple} ✓". Other
guests see confirmed progress only, never names, amounts, counts or pending totals (D6).

- **The public page** `/{slug}/gifts` is part of the template system: `InvitationView.money` (null unless `gifts.money`
  is on) and mode `'gifts'`. The template places `<MoneyGiftsSection gifts={view.money} />` there and a "Send a gift"
  link (`<GiftsLink>`, which shares `RegistryLink`'s personal-link handover) on the site and personal pages. The
  section reuses the registry section's look (`registry.module.css` and its `--registry-*` variables) plus
  `gifts.module.css`. The shell is ISR; `/api/gifts/goals` loads the UPI details (with a fresh signed QR link) and the
  goals on every visit, never cached.
- **Steps** (focus moves to each step's heading): *Choose your gift* (the goals as radio cards with their progress,
  closed ones marked "Closed" and disabled, plus "General gift"; then ₹501 / ₹1,100 / ₹2,100 / ₹5,100 or another
  amount, ₹1 to ₹10,00,000, Indian grouping) → *Pay* → *Let {couple} know* ("I've sent it", with an optional UPI
  reference and message, and name and contact unless on a personal link) → "Thank you! {couple} will confirm when it
  reaches them."
- **Pay step:** the couple's uploaded QR when there is one (if its signed link fails to load, a drawn one), otherwise a
  QR drawn on the device by `qrcode-generator` from `upi://pay?pa=…&pn=…&am=…&cu=INR&tn=…` (`lib/gifts.ts`
  `buildUpiUrl`: the UPI ID checked against the contract's pattern and sent as is, since some apps don't decode
  `%40`; name and note percent-encoded and cut to UPI's lengths; the amount in rupees with two decimals, no floating
  point). The UPI ID with Copy, "Open UPI app" (that link) only on touch screens (`pointer: coarse`), and the line
  "Your payment goes straight to {couple}'s UPI. Risaina never handles the money."
- **Recording** sends one body with an `idempotencyKey`, retried once after a network failure with the very same body
  (stage 6's helpers), so a double tap or a lost answer never records twice. `409 goal_closed` (or the goal gone) goes
  back to step one with the list reloaded.
- **"Your gifts"**: manage tokens per site in `localStorage` (`risaina:gifts:{slug}`, through the never-throwing
  wrapper), plus the shared RSVP response token and the personal link's identity (stage 6's sessionStorage entry, so
  one guest across RSVP, registry and gifts). `mine` is POSTed to the route handler, so no token is in a website URL.
  Each pledge shows "Waiting for {couple} to confirm", "Received by {couple} ✓", "Not received: please check with
  {couple}" or "Withdrawn", with Withdraw (confirmed first, and saying it doesn't move any money) while waiting.
- **Dashboard → Money gifts** (`/dashboard/[id]/gifts`):
  - the money switch with its explanation (moved here from Settings, which now only links to this tab and never sends
    `gifts`); switching on without a UPI ID or QR is explained before asking the API, and `409 upi_missing` is put in
    plain words too;
  - **Your UPI**: the UPI ID (format checked on blur and on save, spaces dropped), the name on the account, "Check it
    with your phone" (a test QR without an amount), and the QR picture: upload, replace and remove (confirmed), with
    a preview from `GET …/upi-qr`. Pictures over 2 MB, or HEIC and other types, are redrawn on a canvas in the
    browser first (`lib/image-resize.ts`: PNG, then JPEG at falling sizes; white behind JPEG; no library). The file
    goes to the website's route handler, which asks the API for the signed upload, PUTs the bytes to storage server
    to server and completes it, so the storage bucket needs no CORS rule for the website (a route handler because
    server actions take at most 1 MB);
  - **At a glance**: confirmed by you, gifts waiting and their total, marked not received;
  - **Goals**: add, edit (target in rupees, what guests see: amount, percent or nothing, picture link with preview,
    note), close or reopen, hide or show, move up and down, delete. A goal with pledges answers `409 has_pledges`,
    and the row then offers "Close it" or "Hide it" instead;
  - **Gifts guests recorded**: filtered by status and goal (`goalId=general` for General gifts), "Show more" by cursor,
    each with the guest, contact, goal, date, UPI reference and message, and **Mark received** / **Mark rejected** /
    **Back to pending**, each asking first under "Check your UPI app or bank statement before confirming." The totals
    and the goal's confirmed amount follow at once and are then refreshed from the API. Export CSV streams the API's
    file through `/dashboard/[id]/gifts/export.csv`.

### The couple's Overview (stage 9)

Contract: `docs/specs/2026-12-09-stage9-contract.md`. `/dashboard/[id]` is the couple's home for their site. It
calls `GET /celebrations/:id/overview` (owner or partner) alongside the celebration. All the logic is in
`lib/overview.ts` (pure, tested); the pieces are in `components/dashboard/overview/`.

- **Waiting for you** (only when `money.pendingCount > 0`, even if money gifts were switched off since): "3 gifts
  waiting for you to confirm", the reminder to check the UPI app or bank statement first, and a link to Money gifts.
- **Totals cards**, each a link to its tab: guests (people in all, personal links opened), replies (people attending,
  can't come, maybe, still to reply), the registry (reserved of needed, still needed, delivered) only when it's on,
  and money gifts (confirmed by you, waiting and their total) only when they're on. Numbers use Indian grouping.
- **Next steps**: add your events, choose a design, publish, share your link, add guests, turn on gifts, set up UPI.
  Each ticks itself: events > 0; any saved design choice (`templateSettings` not empty); published; published and
  guests arriving (a personal link opened, a reply, or any recent activity: the website can't see a WhatsApp
  message); guests > 0; the registry or money gifts on; a UPI ID or QR saved (from the overview, or the celebration
  when the overview leaves registry or money out). "Set up UPI" is optional for a couple who turned on only the
  registry. When every step is done the list folds into one line.
- **Recent activity**: the newest 10 replies, reservations and money gifts with an emoji per kind (named for screen
  readers) and "5 minutes ago" once the page is in the browser. The API returns it to the couple only.
- The share link and publishing ("Your site"), events, settings, the partner card and Delete stay where they were.
  On a phone "Your site" still comes first.
- **Fallback**: if the overview call fails for any reason (an older server answers 404, a sleeping one doesn't
  answer, the answer can't be read), the page is the Overview from before, without the new sections.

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
the owner-data adapter and the preview page's access (`tests/design.test.ts`). Stage 5 adds the RSVP checks,
payloads, retry, token storage, error mapping and template rendering (`tests/rsvp.test.ts`), the CSV parser,
column guessing, row preparation and batch results (`tests/import.test.ts`), and the RSVPs tab helpers and the
export's header passthrough (`tests/rsvps-dashboard.test.ts`). Stage 6 adds rupee formatting and paise
conversion, the reserve checks, payloads, idempotency key reuse and the single retry, token storage (manage,
personal, shared response token), error mapping, the live list's states and template rendering
(`tests/registry.test.ts`), and the gift form's checks, reordering, totals and the Registry tab's errors
(`tests/registry-dashboard.test.ts`). Stages 7–8 add the UPI link (encoding names and notes, amounts to two
decimals, refusing a bad UPI ID), amount parsing and its ₹1–₹10,00,000 limits, the pledge checks, payloads and the
route handler's schema, idempotency key reuse on the single retry, status labels, that progress never carries pending
amounts or names from the API answer to the page, error mapping, token storage and template rendering
(`tests/gifts.test.ts`), and the UPI ID check, the goal form, decisions, totals, the QR upload's headers and URL
check, the image-shrinking plan and the Money gifts tab's errors (`tests/gifts-dashboard.test.ts`). Stage 9 adds
reading the overview and the fallback when it is unavailable, every combination of the checklist, the totals cards
(₹ and people counts with Indian grouping) and the recent-activity labels (`tests/overview.test.ts`).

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
    open it in a private window: "Dear Rohan", only the Wedding, "for up to 3 guests", and the RSVP form when the Wedding takes replies (otherwise "Please let … know"). Back on
    the dashboard after a reload: "Link created · Opened just now · New link to copy it again".
17. New link → confirm → the old link shows "This invitation isn't available" (404); the new one works.
    Turn personal links off → the link is a 404; on again → it works. Remove link → 404.
18. Edit a guest in two tabs → the second save explains the conflict and shows the latest details.
19. Check `/dashboard/{id}/guests` and a public page at 360 px wide: no sideways scrolling.

Guests and RSVP (stage 5, about 15 minutes, a phone helps):

20. Overview → an event → turn on "Let guests reply online", set a reply-by date; another event with a date in the
    past. Turn on money gifts only.
21. Public site in a private window → the form lists the open event, the past one says "replies closed". Send
    with no name → the error summary takes focus. Reply → "Thank you, …!" Reload → "You've replied" →
    Change my reply → change it (phone or email again) → the same reply changes on the dashboard, no new guest.
22. "Planning a gift?" shows "A money gift" but not "A gift from the registry".
23. A personal link → their name, only their events, counts up to their party size, their earlier answer.
24. RSVPs → counts match; filter by event and "Can't make it"; a public reply with the same name and phone as a
    guest shows "Possible duplicate of …"; Record an answer for a guest; Delete a reply; Export CSV opens in Excel
    with Hindi names intact.
25. RSVPs → "No reply yet" → New link → Remind on WhatsApp opens with the link and the date.
26. Guests → Import → the template CSV filled in Excel (with a Hindi name, a quoted note with a line break) and an
    .xlsx from Google Sheets → the columns are guessed → the preview → Import → the guests appear.
27. Check the form, the RSVPs tab and the import at 360 px wide: no sideways scrolling.

Gift registry (stage 6, about 15 minutes, two browsers or a private window):

28. Registry tab → turn the registry on → add a gift with a price of "2,499.50" (the hint says ₹2,499.50), a
    picture link (the preview shows; a wrong link says it can't load), a shop link and 4 wanted. Add two more;
    move one up and down; hide one. The public site shows "Gift registry"; the hidden gift isn't on the registry.
29. Public registry in a private window → "I'll get this" on the 4-wanted gift → 2 → name and phone → "Reserved
    for you"; the card says "2 of 4 still needed"; reload → "Your reservations" is still there. Reply to the RSVP
    in the same browser: the dashboard shows one guest, not two.
30. Open the registry in a second browser too. In the second, reserve 1 of that gift; in the first (without
    reloading) try for 2 more → "Someone just reserved this. 1 left." and the card refreshes. Cancel my
    reservation → confirm → the units are free again.
31. A personal link → "See the gift registry" → "Reserving as {name}", no name or contact fields; the address bar
    shows only /{slug}/registry. Reserve; the dashboard shows it "from their personal link".
32. Registry tab → Reservations → the guests' names and contacts; Mark delivered; Cancel reservation (confirm).
    Edit the quantity below what is reserved → the plain explanation. Delete a reserved gift → the second
    confirmation → it goes, and the guest's "Your reservations" no longer lists it. Turn the registry off → the
    registry page is a 404 and the site's link is gone.
33. Check the registry page and the Registry tab at 360 px wide: no sideways scrolling.

Money gifts (stages 7–8, about 20 minutes, two browsers and an Android phone with a UPI app):

34. Settings → the Gifts box only says "Money gifts: off" and links to the Money gifts tab. Money gifts tab → tick the
    switch with no UPI → the explanation, nothing saved. Type `rohan` as the UPI ID → "has an @ in it"; your real UPI
    ID → Save → "Check it with your phone" → scan it with your UPI app: it opens the payment screen with your name
    (don't pay). Turn money gifts on; the public site shows "Send a gift".
35. Upload a phone screenshot of your bank app's QR over 2 MB → "made the picture smaller", the preview shows; reload →
    the preview still shows. Replace it with a PNG; Remove → confirm. With money gifts on and no UPI ID, Remove →
    the `upi_missing` explanation.
36. Add goals "Honeymoon" (₹50,000, amount), "Home" (₹2,00,000, percent) and "Car" (nothing shown); move one; close
    "Car"; hide "Home". The public page lists Honeymoon and Car ("Closed", can't be picked), not Home.
37. Public page in a private window → Honeymoon → ₹2,100 → Continue: on a laptop a drawn QR with "₹2,100 is filled
    in" and Copy UPI ID, no "Open UPI app". On the phone: "Open UPI app" opens the UPI app with your name, ₹2,100.00
    and the note "Honeymoon · gift". **Pay ₹1 for real once**, with another amount of 1, in GPay, PhonePe and Paytm if
    you can (the amount, the name and the note should show in each, and the QR scan should match), then "Next: let …
    know" → name, phone, reference 4821, a message → "I've sent it" → "Thank you! … will confirm when it reaches
    them." and "Waiting for … to confirm" under "Your gifts". Reload: still there. The progress hasn't moved.
38. Dashboard → Gifts guests recorded → the gift with name, phone, reference and message; At a glance shows 1 waiting,
    ₹2,100. Mark received → the reminder to check your UPI app → "Yes, it reached me" → "Received ✓", confirmed
    ₹2,100, the goal says ₹2,100 of ₹50,000. The guest's page (reload) says "Received by … ✓" and the bar moved.
    Back to pending → the bar goes back. Mark rejected → the guest sees "Not received: please check with …".
39. Record another gift as the guest and Withdraw it (confirm) → "Withdrawn"; on the dashboard it says "Withdrawn by
    the guest" with no buttons. Delete "Honeymoon" → "can't be deleted" with Close it / Hide it. Filter by "Waiting
    for you" and by "General gift". Export CSV opens in Excel with Hindi names intact.
40. A personal link → "Send a gift" → "Sending as {name}", no name or contact fields; the address bar shows only
    /{slug}/gifts. Turn money gifts off → /{slug}/gifts is a 404 and the site's link is gone.
41. Check the gifts page and the Money gifts tab at 360 px wide: no sideways scrolling; with a screen reader, each step
    is announced from its heading.

The couple's Overview (stage 9, about 10 minutes, with a local API that has the overview route):

42. A new celebration → Overview: guests 0, replies 0, no registry or money cards; Next steps "0 of 7 done", each
    step's link goes to the right place (Publish and Share scroll to "Your site", not under the header).
43. Add an event, save a colour on Design, publish, add a guest and make their link, open it in a private window:
    the steps tick themselves after a reload. Turn on the registry only: its card appears and "Set up UPI" says
    "(optional)". Once every step is done the list folds into "Every step is done".
44. Record a money gift as a guest → "Waiting for you: 1 gift waiting for you to confirm" with the UPI reminder;
    the money card shows it waiting; Recent activity shows it with "just now". Confirm it on Money gifts → back on
    the Overview the waiting box is gone and the confirmed amount moved.
45. Stop the API's overview route (or point the website at an older API) → the Overview still loads exactly as
    before: events, settings, the share link, publishing and the partner card.
46. Check the Overview at 360 px and at desktop width, in light and dark: no sideways scrolling; with a screen reader
    the steps say "Done" or "To do" and the activity icons are named.
