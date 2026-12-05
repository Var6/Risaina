# Stage 3 contract: public invitation pages and personal guest links

Owner decision D5:
- Every event has a public link that anyone can open, and it keeps working even when personal links exist.
- Each guest can optionally get a personal link that identifies them, fills in their details, records when it was opened
  and prevents duplicate responses. A link can be for one person or a family.
- The couple chooses whether to use personal links (`celebration.personalLinks`).

RSVP itself (the form, its storage and the counts) is **stage 5**. This stage builds the guest records personal links
need, the pages guests open, and sharing. Guests never need an account or the app.

## Server (additive; reuse `CelebrationAccess` for every owner route)
Collection **guests** (see `docs/specs/2026-12-05-events-registry.md` §3):
- Fields: `celebrationId`, `name` (1–120), `phone?` (≤ 30), `email?` (≤ 254, valid), `household?` (≤ 120),
  `partySizeMax` (1–20, default 1), `eventIds[]` (an empty list means all events), `inviteTokenHash?`, `inviteTokenCreatedAt?`,
  `openedAt?` (first open), `lastOpenedAt?`, `openCount`, `source` (`manual`), `notes?` (≤ 1000), `version`.
- Indexes: `{celebrationId, createdAt}`, `inviteTokenHash` unique and sparse.
- At most 2,000 guests per celebration.
- Tokens are 24 random bytes in base64url (32 characters), shown only once when created or rotated, and stored as SHA-256.
- Deleted with the celebration (add it to `deleteCelebrationsCascade`) and with account deletion. Included in `/me/export`.

Owner routes:
| Method & path | Body | Response |
|---|---|---|
| GET `/celebrations/:id/guests?cursor=&limit=` | – | `{items: Guest[], nextCursor}` (limit ≤ 200, sorted by name). `Guest` never includes the token. It shows `hasLink`, `openedAt`, `lastOpenedAt` and `openCount`. |
| POST `/celebrations/:id/guests` | `{name, phone?, email?, household?, partySizeMax?, eventIds?, notes?}` | 201 `{guest}` |
| PATCH `/celebrations/:id/guests/:guestId` | any of the above, plus `expectedVersion?` | `{guest}` |
| DELETE `/celebrations/:id/guests/:guestId` | – | 204 |
| POST `/celebrations/:id/guests/:guestId/link` | `{}` | 201 `{url, token}`: a new link replaces any old one, so the old link stops working. `url` = `${PUBLIC_SITE_URL}/i/${token}`. The new env var `PUBLIC_SITE_URL` defaults to `https://risaina.app`. |
| DELETE `/celebrations/:id/guests/:guestId/link` | – | 204 (removes the personal link) |

Public route (rate-limited per IP; no account):
| GET `/public/i/:token` | `200 {celebration: PublicCelebration, events: PublicEvent[] (only the guest's events), guest: {name, household, partySizeMax}}` |
- It records `openedAt` (first time), `lastOpenedAt` and `$inc openCount`.
- It answers 404 when the token is unknown or removed, when the celebration isn't published, or when the couple has turned personal links off.
- It sends no cache headers (`Cache-Control: private, no-store`), because the page is personal.
- It never returns guest contact details, notes or other guests.

Hardening found in stage 1:
- Reserve event slugs that would clash with planned pages: `registry gifts rsvp i embed photos gallery
  guests admin`. They return 400 or receive a suffix when derived.
- **Real visitor IP for rate limits.** The website forwards the guest's IP in `X-Forwarded-For`, but a client that calls the
  API directly could set that header itself.
  - When the new env var `WEB_PROXY_SECRET` is set, the server only trusts a client IP sent by the website in the new header
    `X-Risaina-Client-IP` if the request also carries `X-Risaina-Proxy: <secret>`.
  - Without the secret, the behaviour stays as today.
  - Document both env vars. The owner sets the same secret on Render and Vercel, which is free.

## Website
- **Public site page `/{slug}`** and **event page `/{slug}/{eventSlug}`** (still the placeholder layout; the real template is
  stage 4, so keep a clean `InvitationView` data object that a template will render):
  - a share bar: Copy link, WhatsApp (`https://wa.me/?text=` with a warm prefilled message), the phone's share sheet, and a QR code
    drawn on the device with no network service (a tiny dependency-free generator, or one small well-known library);
  - Open Graph tags and an image per page (`opengraph-image` with the couple's names and the event's date), so WhatsApp shows a nice card;
  - "Add to calendar": an `.ics` download per event and a Google Calendar link;
  - map link, schedule, dress code, and countdown to the event date;
  - unpublished, deleted or archived sites show a gentle "This invitation isn't available" page with status 404.
- **Personal page `/i/{token}`**: "Dear {name}" (or "Dear {household}"), only their events, "for up to N guests" when
  `partySizeMax > 1`, and a clear note that an RSVP is coming soon (stage 5).
  - Never cached (`dynamic`, no ISR).
  - `<meta name="robots" content="noindex">`, and a `Referrer-Policy` of `no-referrer` on this route so the token doesn't leak.
  - Unknown or turned-off links show the not-available page.
- **Dashboard → Guests** (needed to give out personal links):
  - a list with search, add and edit, delete;
  - "Create link" / "New link" (warns that the old link stops working), and "Remove link";
  - Copy and WhatsApp for each guest. The WhatsApp message uses their name and their link.
  - the opened status ("Opened 2 days ago"), and pagination.
  - The `personalLinks` setting moves here with a plain explanation. When it's off, links aren't offered and existing ones stop working until it's turned back on.
  - CSV/Excel import comes in stage 5.
- Fix two issues from the stage 1 screenshots:
  - The settings form's sticky "Save changes" bar covers the first field on phones.
  - Time zones show as raw names ("Asia/Calcutta"). Show them as friendly names ("India time (GMT+5:30)"), and send
    `Asia/Kolkata` and other current names when saving.

## Android (small follow-up from stage 2)
Decision D4 says anyone in the app should be able to create a wedding website. Today Settings only opens once you're paired.
- Add a "Wedding website" entry to the pairing screen (next to "Privacy & account"), opening the existing Wedding website screen.
- Make sure that screen works while unpaired: no partner names are prefilled, and no partner lines show.
- It must not change the pairing gate otherwise.
