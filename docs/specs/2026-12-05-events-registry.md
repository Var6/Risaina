# Events, digital invitations and gift registry — architecture (2026-12-05)

Status: **decisions final (owner, 2026-12-05); implementation in progress, stage by stage.**
Earlier audit findings are kept in section 9.

## 1. Owner decisions (binding)
| # | Decision | Where it lives in the design |
|---|---|---|
| D1 | **Money gifts go straight to the couple's own UPI** (QR code and/or UPI ID). Risaina never processes, holds or moves money and has no payment gateway. A guest records a **pledge**, which starts as `pending`. The couple marks it `received` or `rejected`. Only `received` raises a goal's collected amount. | `giftGoals`, `contributions` (status machine), the celebration's `upi` settings. `method: 'upi_direct'` keeps a future gateway an additive change. |
| D2 | One default template. Premium templates show as **locked previews marked "Coming soon"**. No subscriptions, purchases or prices. | A template registry in code with `tier`; premium cannot be selected (server-checked). No `entitlements` collection yet. |
| D3 | The default template is a **placeholder** until the owner's reference design arrives. It must be replaceable without database or logic changes. | Templates are pure rendering components that take one `InvitationView` object. The database stores only `templateId` + `templateSettings`. |
| D4 | **Anyone who signs up on the website can create a site** and add their partner later through a secure link. The mobile app must create sites, pair, accept website partner links, and manage the same sites. One backend, one database, one account system. | Pairing **reuses the app's existing couple pairing** (single-use 24 h codes). The website adds a link form, `risaina.app/join/{code}`, which also opens the app through Android App Links. Site access: the owner, or the owner's active-couple partner (section 3). |
| D5 | **Public event links** (anyone can view, RSVP, reserve and pledge) **and optional personal guest links** (prefilled, open tracking, no duplicate responses, individual or family). The public link always works. The couple chooses whether personal links are used. | `celebrationEvents.publicSlug`; `guests.inviteTokenHash`; `celebrations.personalLinks` flag; RSVP uniqueness rules (section 3). |
| D6 | **Contributors are anonymous to other guests.** Public responses carry only goal totals (target, confirmed collected, remaining), never names, amounts or lists. The couple sees the full private history. | Enforced in the backend: the public DTOs have no contribution fields at all, and contributions are readable only by owner routes. Covered by tests. |
| D7 | **Free tier only.** No Render upgrade, no paid email, no paid services. Explain limits instead. | Section 6 (cold-start mitigations on free infrastructure, all optional). |
| D8 | **Build order:** sites → partner pairing (web + app) → public pages and personal links → default template → guests and RSVP → physical registry with locking → money goals with UPI → pledges and confirmation → privacy and couple dashboard → external media and integrations → premium previews. | Section 7. |

## 2. What exists (audit summary)
- **Backend** (Render free): Node 24, Fastify 5, Zod, MongoDB Atlas M0, R2, FCM, events/outbox; 495 tests.
  - No migrations: collections and validators are made at boot, and `collMod` isn't allowed. Atlas M0 supports transactions.
  - **Name clashes to avoid:** `events` is the app's sync log and `invitations` holds pairing codes.
- **Accounts:**
  - Email/password and Google ID-token sign-in.
  - JWT access token plus rotating single-use refresh token, sent in JSON bodies.
  - `requireCouple` demands an active couple.
  - Pairing: `POST /invitations` makes a pending couple and a code; `POST /invitations/accept` activates it.
- **Android app:** Kotlin, Compose, Hilt, Room 6.
  - Pairing screens already create and enter codes.
  - Deep links use `risaina://app/...`. There are no `https` App Links yet, and `assetlinks.json` is prepared in `website/`.
- **Website:** none live. `website/` holds an unpublished static draft that will be moved into the Next.js app.
  - risaina.app is on Vercel, and the CLI is signed in.

## 3. Data model (new collections only; no existing collection changes shape)
Integer paise for money; `createdAt`/`updatedAt` everywhere; validators use patterns, not enums.

**Access rule (D4).** A user can manage a celebration when `user == ownerUserId`, **or** the user's active couple
contains `ownerUserId`.
- Pairing on the web or in the app therefore grants the partner access with no extra step.
- Unlinking removes the partner's access; the owner keeps the site.
- Duplicate partners are impossible because pairing allows exactly two people (existing `alreadyPaired` rules).
- Couple purge on unlink does **not** delete celebrations: guest data belongs to the site, not the chat.

- **celebrations**
  - Identity and status: `ownerUserId`, `slug` (unique, lowercase, editable while unpublished), `title`, `partnerNames {a, b}`, `status` (`draft|published|archived`).
  - Look: `templateId`, `templateSettings`, `cover` (media ref), `story` (short text).
  - Gifts and privacy: `personalLinks` (bool), `presence {enabled, message}`, `gifts {money: bool, physical: bool}`, `upi {qrMediaId?, upiId?, payeeName?}`, `contributorVisibility` fixed at `anonymous` for now (D6).
  - Other: `timeZone`.
  - Indexes: `slug` unique, `ownerUserId`.
- **celebrationEvents**: `celebrationId`, `slug` (unique per celebration), `kind` (string: engagement, haldi, mehendi,
  wedding, reception, anniversary, custom…), `title`, `description`, `startsAt`, `endsAt?`, `venue {name, address, mapUrl}`,
  `schedule [{time, title, note}]`, `dressCode?`, `invitation {mode: template|upload|external, mediaIds[], externalUrl?}`,
  `rsvpOpen` (bool), `rsvpDeadline?`, `order`.
  - Public URL: `risaina.app/{slug}` (site) and `risaina.app/{slug}/{eventSlug}` (event).
- **celebrationMedia**: `celebrationId`, `kind` (`upload|external`), `r2Key?` | `url?`, `type` (`image|pdf`),
  `album` (`cover|invitation|prewedding|gallery|photographer|upi_qr`), `caption`, `order`, `linkCheck {status, at}`.
  - External links are stored, never downloaded.
  - Uploads go to R2. Public pages get 7-day signed GET URLs inside the cached page data, so images load from R2 even while Render sleeps.
- **guests**: `celebrationId`, `name`, `phone?`, `email?`, `household?`, `partySizeMax` (1 = individual, more = family),
  `eventIds[]`, `inviteTokenHash?` (personal link), `openedAt?`, `source` (`manual|import|public_rsvp`), `notes?`.
  - Indexes: `celebrationId`, `inviteTokenHash` unique sparse.
- **rsvps**: `celebrationId`, `eventId`, `guestId`, `status` (`attending|declined|maybe`), `partySize`, `giftIntent`
  (`none|physical|money|undecided`), `message?`, `via` (`personal|public`).
  - Unique `{eventId, guestId}`: a personal link updates its one response.
  - A public RSVP creates a guest with `source: public_rsvp`. Re-submissions from the same browser update it (a stored response token). Fuzzy duplicates are flagged to the couple, not merged silently.
- **registryItems**: `celebrationId`, `name`, `description`, `image` (media ref or external URL), `productUrl?`,
  `pricePaise?`, `quantityRequired`, `quantityReserved`, `quantityDelivered`, `status` (`available|fully_reserved|hidden`), `order`.
- **reservations**: `itemId`, `celebrationId`, `guestId`, `quantity`, `status` (`active|cancelled|expired|delivered`),
  `expiresAt?`, `manageTokenHash`.
  - **Locking:** one transaction runs `findOneAndUpdate({_id, $expr: quantityReserved + q <= quantityRequired}, {$inc: {quantityReserved: q}})` and inserts the reservation. Cancel and expire `$inc` back in a transaction.
  - A cleanup job expires stale holds (the existing cleanup worker).
- **giftGoals**: `celebrationId`, `title`, `description`, `targetPaise`, `confirmedPaise` (changes only inside the transaction that
  moves a contribution into or out of `received`), `status` (`open|closed|hidden`), `order`.
- **contributions** (pledges): `goalId`, `celebrationId`, `guestId?`, `contributorName`, `contact?`, `amountPaise`,
  `message?`, `method` (`upi_direct`; later `gateway`), `status` (`pending|received|rejected|withdrawn`), `guestReference?`
  (for example the last 4 digits of the UPI reference, which helps the couple match it), `decidedBy?`, `decidedAt?`,
  `idempotencyKey` (unique, so a double tap makes one pledge).
  - A future gateway adds `provider`, `providerOrderId` and so on, with no rebuild.
- **Templates (code):** `web/src/templates/{id}/` holds the component, `manifest.ts` (`id`, `name`, `tier: free|premium`, `preview`,
  `settingsSchema`) and the preview image. The registry lists them. Selecting a premium template is rejected by the server
  while premium is "coming soon".

## 4. API (under `/api/v1`)
**Owner routes** (`authenticate` plus the access rule): `celebrations`, with its `events`, `media` (presigned upload and
external URL), `guests` (plus import preview and commit for CSV/XLSX parsed in the browser, then sent as JSON rows),
`guests/{id}/link` (create or rotate a personal link), `rsvps`, `items`, `reservations` (mark delivered or cancel),
`goals`, `contributions` (`PATCH` to received, rejected or pending), `stats`.

**Public routes** under `public/` (no account; rate-limited per IP; only guest-safe fields):
- `GET c/{slug}`, `GET c/{slug}/{eventSlug}`, `GET p/{token}` (personal link: marks opened, returns the guest's prefill);
- `POST rsvp`;
- `POST items/{id}/reserve`, `POST reservations/cancel` (with the manage token);
- `POST goals/{id}/pledges`.

Public responses never include guest lists, contact details, contributions or reservation identities (D6).

**Pairing:** the existing endpoints, unchanged, plus `GET invitations/preview?code=` (public: the inviter's display name
only, so the join page can say "Aanya invited you").

**App to website handoff:** `POST auth/web-handoff` (signed in) returns a single-use 60-second code. The web route
`/auth/handoff?code=` exchanges it for a session. This lets the app open the full dashboard in a Custom Tab
already signed in.

## 5. Web app (`web/`, Next.js App Router + TypeScript, on Vercel, domain risaina.app)
- **Public:**
  - `/`, `/privacy`, `/terms`, `/delete-account` (from the static draft);
  - `/{slug}`, `/{slug}/{event}` (ISR cached, Open Graph for WhatsApp previews), `/{slug}/registry`, `/i/{token}`, `/join/{code}`.
- **Signed in:** `/signin`, `/signup`, and `/dashboard/...` (sites, events, guests, RSVPs, registry, goals and pledges, media, settings, partner).
- **Auth:** Next.js server routes call the backend and keep access and refresh tokens in **httpOnly, Secure, SameSite=Lax cookies**.
  The browser never holds tokens, and the backend's CORS stays closed. Google sign-in uses Google Identity Services and the
  existing `/auth/google`. **The owner must add `https://risaina.app` as an authorised JavaScript origin** on the
  "Risaina Server" OAuth client.
- **Design:** the app's tokens (Fraunces/Inter; plum, rosewood, blush, ivory), mobile-first, with loading, empty, error and success states.

## 6. Free-tier limits and what we do about them (D7)
| Limit | Effect | Mitigation (free) |
|---|---|---|
| Render free sleeps after 15 min; first request takes about 30–60 s | Slow first RSVP or pledge | Public pages are served from Vercel's cache (ISR), so guests don't wait for page views. Form submits show "Sending… this can take up to a minute the first time" and retry once. **Optional, free, owner's call:** a GitHub Actions or UptimeRobot ping every 10 min keeps it awake (one service fits in Render's 750 free hours/month). Not switched on without approval. |
| Vercel Hobby is non-commercial | Fine while nothing is sold | Revisit before any premium sale (D2). |
| Atlas M0 512 MB | Text data only. Media lives in R2, so this is enough for a long time | Pagination and indexes. |
| R2 free 10 GB | Invitation images and PDFs | Uploads are resized in the browser; PDFs are capped at 10 MB. |
| No paid email | Invitations go out by WhatsApp, copy link, QR or `mailto:` | An email service stays optional and configurable. |

## 7. Stages (D8 order), each with tests and a short report
1. **Sites and events:** backend module, Next.js app (marketing, auth, dashboard: create, edit and publish sites and events).
2. **Partners:** the join link on the web; app App Links for `risaina.app/join/*`; app "Wedding website" screen plus the handoff to the dashboard.
3. **Public pages and personal links.** 4. **Placeholder default template + template registry.**
5. **Guests and RSVP** (manual, CSV/XLSX import, stats). 6. **Physical registry + transactional reservations.**
7–8. **Money goals with UPI QR/ID, pledges, couple confirmation.** 9. **Privacy enforcement and dashboard totals.**
10. **External images and galleries, link checks, embed widget and snippet.** 11. **Premium previews, "Coming soon".**

## 8. Setup the owner must do (no cost)
- Google Cloud → OAuth client "Risaina Server" → authorised JavaScript origins: add `https://risaina.app` (and `http://localhost:3000` for development).
- Vercel environment variables: `RISAINA_API_URL`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `SESSION_COOKIE_SECRET`. Documented in `web/README.md`.
- A new app build for App Links and the wedding screen, published when the owner chooses (website first).

## 9. Risks
- Guest personal data falls under the DPDP Act: collect the minimum, keep it private, delete it with the site, and update the privacy policy and terms before sharing real invitations.
- Public forms can attract spam. Mitigations: rate limits, a honeypot field, and optional free Cloudflare Turnstile.
- UPI pledges are honour-based. The page states that payment happens directly between the guest and the couple, and nothing counts until the couple confirms it.
- Cold starts on the free tier (section 6).
