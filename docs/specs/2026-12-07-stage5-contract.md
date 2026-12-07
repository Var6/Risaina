# Stage 5 contract: guests and RSVP

Owner decision D5: guests RSVP from the **public link** (anyone) or their **personal link** (prefilled, one response per
guest per event, no duplicates). Guests never need an account or the app. The couple sees every response, with counts per
event, and can import their guest list from a spreadsheet.

Builds on stage 3 (`guests`, personal links) and the data model in `docs/specs/2026-12-05-events-registry.md` §3.

## Server (additive)
Collection **rsvps**:
- Fields:
  - `celebrationId`, `eventId`, `guestId`;
  - `status`: `attending|declined|maybe`;
  - `partySize` (0–20; 0 only when declined, and never more than the guest's `partySizeMax` on a personal link);
  - `giftIntent`: `none|physical|money|undecided`, default `undecided`;
  - `message?` (≤ 500), `dietary?` (≤ 200);
  - `via`: `personal|public`;
  - `respondedAt`, `updatedAt`, `version`.
- Index: unique `{eventId, guestId}`, plus `{celebrationId, eventId}`. Validators use patterns, not enums.
- Deleted with the guest, the event (also remove `eventId` from responses), the celebration and the account. Included in `/me/export`.

Guests gain `source: manual|import|public_rsvp`, which already exists as a field, plus:
- `responseTokenHash?` (unique sparse): for public RSVPs only, so the same browser can change its answer later.
- `possibleDuplicateOf?`: a guestId set when a public RSVP's normalised name plus phone or email matches an existing guest. It's flagged, never merged.

Public routes (rate-limited per IP; honeypot field `website` must be empty, otherwise the server answers a fake 201 and stores nothing):
| Method & path | Body | Response |
|---|---|---|
| POST `/public/rsvp/personal` | `{token, responses: [{eventSlug, status, partySize, giftIntent?, message?, dietary?}]}` | 200 `{responses}`: one per event in the guest's invite. A resubmission updates (upsert on `{eventId, guestId}`). 404 rules as `GET /public/i/:token`. |
| POST `/public/rsvp` | `{slug, name, phone?, email?, responses: [...], responseToken?, website?}` | 201 `{responseToken, responses}`: the first time, it creates a guest (`source: public_rsvp`) and returns a 32-character token, stored hashed, which the browser keeps in localStorage. With a valid `responseToken` it updates that guest's responses instead. |
| GET `/public/rsvp/mine?slug=&token=` | – | `{guest: {name}, responses}` so the page can show "You replied: Attending, 3 guests" with Change. Personal links get the same through `GET /public/i/:token`, extended with `responses`. |
- Every response is only accepted for events with `rsvpOpen: true` and before `rsvpDeadline`. Otherwise 409 `rsvp_closed` per event.
- The site must be published.
- Public RSVP sizes are capped at 10 per response.
- `Cache-Control: private, no-store` on every route.

Owner routes (`CelebrationAccess`):
| GET `/celebrations/:id/rsvps?eventId=&status=&cursor=&limit=` | `{items: [{rsvp, guest: {id, name, household, phone, email, source, possibleDuplicateOf}}], nextCursor}` |
| GET `/celebrations/:id/rsvps/stats` | per event: `{eventId, invitedGuests, invitedPeople (sum partySizeMax), responded, attending, attendingPeople, declined, maybe, noReply}`; `invited` counts guests whose `eventIds` include the event (empty = all) |
| PUT `/celebrations/:id/guests/:guestId/rsvps/:eventId` | the couple records an answer they got by phone (`via: personal`) |
| DELETE `/celebrations/:id/rsvps/:rsvpId` | 204 |
| POST `/celebrations/:id/guests/import` | `{rows: [{name, phone?, email?, household?, partySizeMax?, events?: string[] (event slugs or titles), notes?}], dryRun: boolean}` → `{created, skipped: [{row, reason}], duplicates: [{row, guestId}]}`. At most 500 rows per call; the 2,000-guest cap still applies. `source: import`. Duplicates (same normalised name and the same phone or email) are skipped and reported, never merged. |
| GET `/celebrations/:id/rsvps/export.csv` | CSV of guests × events with answers; UTF-8 with a BOM so Excel opens Hindi names correctly; `Content-Disposition: attachment` |
- The existing per-user write rate limit covers the writes.
- Tests cover each rule: uniqueness, deadline and closed, honeypot, token reuse, size caps, stats counts, import dry run and commit and duplicates, cascades, export escaping (formula injection: prefix cells that start with `= + - @` with `'`).

## Website
- **Public site and event pages:** an RSVP section for events with RSVP open.
  - Name, phone or email (one is required), and for each event Attending / Maybe / Can't make it, guests count, gift intent
    ("Planning a gift?" with Not sure / A gift from the registry / A money gift / No), message and dietary needs.
  - The registry and money options appear only when the couple has turned those gifts on.
  - After sending: "Thank you, {name}!" with a summary and "Change my reply", using the stored response token.
  - Clear closed and deadline states.
  - The submit button says "Sending… the first reply can take up to a minute" after 3 s, and retries once on a network error
    with the same token so nothing is duplicated.
  - The pages stay ISR-cached: the form is a client component that posts through a Next route handler, which forwards the
    visitor IP with the stage 3 proxy headers.
- **Personal page `/i/{token}`:** the same form prefilled, sizes capped at their `partySizeMax`, only their events, and
  shows their existing answers.
- **Dashboard → RSVPs** (a tab):
  - stats cards per event (attending people, declined, maybe, no reply);
  - a filterable list (event, status), "Possible duplicate of {name}" badges, and recording an answer for a guest;
  - Export CSV;
  - a WhatsApp reminder for guests with no reply who have a personal link ("New link to copy it again" if the link isn't in memory).
- **Dashboard → Guests:** "Import from a spreadsheet".
  - CSV and XLSX are parsed **in the browser**. Use SheetJS from its official CDN tarball, or a small CSV parser plus
    `read-excel-file`; check the license and size first.
  - A column-mapping step (auto-guesses Name, Phone, Email, Household, Party size, Events, Notes).
  - A preview with the dry-run results (created, skipped with reason, duplicates), then Import.
  - A downloadable template CSV.
- **Event form:** the `rsvpOpen` switch and `rsvpDeadline` date (existing fields; check they're editable).

## Android
None this stage. The app keeps linking to the web dashboard.

## Privacy
- Guests' phone numbers and emails are only ever returned on owner routes.
- Public responses never list other guests.
- Update the privacy policy text in `backend/public/legal` to mention guest RSVP data:
  - what is collected (name, contact, answers);
  - why (the couple's invitation);
  - that it's deleted with the site;
  - that it's not shared or sold.

  Run `web/scripts/sync-legal.mjs`. Keep the wording plain. It's a change the owner should read before real invitations go out.
