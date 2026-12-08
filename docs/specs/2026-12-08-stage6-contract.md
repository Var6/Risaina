# Stage 6 contract: physical gift registry with reservation locking

The couple lists the gifts they'd like. A guest reserves one (or a few of a multi-quantity item) so two guests don't buy
the same thing. Reservations are **transactional**: two guests can never both get the last one. Guests need no account.
Money gifts are stage 7–8.

Privacy (D6, applied to the registry too):
- Other guests see only availability ("2 of 4 still needed", "Reserved").
- Other guests never see who reserved, or how many each person took.
- The couple sees every reservation with the guest's name and contact.

Data model: `docs/specs/2026-12-05-events-registry.md` §3 (registryItems and reservations).

## Server (additive)
**registryItems**:
- `celebrationId`, `name` (1–120), `description?` (≤ 1000);
- `imageUrl?`: https only, an external link, never downloaded (uploads come in stage 10);
- `productUrl?` (https), `pricePaise?` (integer, 0 to 10,00,00,000), `quantityRequired` (1–100), `quantityReserved`, `quantityDelivered`;
- `status`: `available|hidden`. "Fully reserved" is derived, never stored, so it can't drift.
- `order`, `version`, `createdAt`, `updatedAt`.
- Index `{celebrationId, order}`. At most 300 items per celebration.

**reservations**:
- `celebrationId`, `itemId`, `guestId`, `quantity` (≥ 1);
- `status`: `active|cancelled|delivered`;
- `manageTokenHash` (unique), `via` (`personal|public`), `note?` (≤ 300), `createdAt`, `updatedAt`, `cancelledBy?` (`guest|couple`).
- Indexes: `{itemId, status}`, `{celebrationId, createdAt}`, `{guestId}`.

**Locking.** Reserve runs in one transaction:
1. `findOneAndUpdate({_id: itemId, celebrationId, status:'available', $expr: {$lte: [{$add: ['$quantityReserved', q]}, '$quantityRequired']}}, {$inc: {quantityReserved: q}})`.
2. Insert the reservation.

No match means `409 not_enough_left` with `details: {remaining}`. Cancel and `delivered` adjust the counters in the same
transaction: cancel takes `-q` from `quantityReserved`; delivered adds `+q` to `quantityDelivered` and leaves reserved as it is.
Atlas M0 supports transactions. Use the existing transaction helper if there is one; otherwise `session.withTransaction`.
Test the race with 10 concurrent reserves for the last unit: exactly one succeeds.

Who the guest is:
- Through a **personal link**, it's that guest.
- **Publicly**, it's `{name, phone or email}`, with the stage 5 response-token logic: reuse the guest from `responseToken`
  when it's valid for this site; otherwise create a guest with `source: public_rsvp` and the duplicate flag, and return a
  `responseToken`. RSVP and registry then share one guest per browser.

Public routes (rate-limited per IP, honeypot `website`, `Cache-Control: private, no-store`, the site must be published, and `gifts.physical` must be on, otherwise 404):
| Method & path | Body | Response |
|---|---|---|
| GET `/public/c/:slug/registry` | – | `{items: [{id, name, description, imageUrl, productUrl, pricePaise, quantityRequired, remaining, status: 'available'\|'fully_reserved'}]}`: hidden items are left out, items come in order, and there are no names or counts per person |
| POST `/public/registry/reserve` | `{slug, itemId, quantity, idempotencyKey (uuid), note?, token? (personal), name?, phone?, email?, responseToken?, website?}` | 201 `{reservation: {id, itemId, itemName, quantity, status}, manageToken, responseToken?}` |
| GET `/public/registry/mine?slug=&manageTokens=a,b&token=&responseToken=` | – | the visitor's own active reservations (by manage tokens, or every reservation of the personal or response-token guest) |
| POST `/public/registry/cancel` | `{manageToken}` | 200 `{reservation}`; only while `active`; a cancelled reservation can't be cancelled again |
- At most 5 per item per guest, across their active reservations.
- **Idempotency:** `idempotencyKey` is stored on the reservation, unique per celebration.
  - A repeat with the same key returns the original reservation: 200 with the same body, without a new hold. It returns the
    manage token again only when the original request created it in the same browser, so store hashes and keep the plain
    token on the client only.
  - Simplest approach: the repeat returns `{reservation}` with `manageToken: null`, and the client keeps the token from the first answer if it got one.
  - If the first answer was lost, the guest sees the reservation under the personal or response-token identity through `mine`.

Owner routes (`CelebrationAccess`; the existing per-user write limit applies):
| GET/POST `/celebrations/:id/registry/items`, PATCH/DELETE `…/items/:itemId` (PATCH takes `expectedVersion`; `quantityRequired` can't go below `quantityReserved`, which answers `409 below_reserved`; deleting an item with active reservations answers `409 has_reservations` unless `?force=true`, which cancels them with `cancelledBy: couple`) |
| POST `…/registry/items/reorder` `{itemIds: [...]}` |
| GET `…/registry/reservations?itemId=&status=&cursor=` returns `{items: [{reservation, item: {id, name}, guest: {id, name, phone, email, household}}], nextCursor}` |
| PATCH `…/registry/reservations/:id` `{status: 'delivered'\|'cancelled'}` |
| GET `…/registry/summary` returns `{items, totalRequired, totalReserved, totalDelivered}` |
- Cascades: an item delete removes its reservations; a guest delete cancels their active reservations and frees the units.
  Celebration and account deletion go through deleteCelebrationsCascade. `/me/export` includes items and reservations (no hashes).
- Tests for each rule, including the concurrency race and the counter consistency after cancel and delivered.

## Website
- **Public `/{slug}/registry`** (and a "Gift registry" link on the site page when `gifts.physical` is on):
  - The item list comes **live from a client component**, because availability changes. The page shell stays ISR.
  - Each item shows its image (`next/image` unoptimized, or a plain `<img>` with `referrerPolicy="no-referrer"` and `loading="lazy"`), name, price, "2 of 4 still needed", and a "View in shop" link (`rel="noopener noreferrer nofollow"`).
  - "I'll get this" opens a small form: quantity when more than 1 is needed, name and phone or email (prefilled and hidden on personal links), and an optional note to the couple.
  - On success: "Reserved for you", with "Cancel my reservation".
  - Manage tokens are stored in localStorage per site (with try/catch), and "Your reservations" lists them.
  - `409 not_enough_left` reads: "Someone just reserved this. {n} left."
  - The cold-start message and one safe retry come from stage 5's helper. The retry resends the same `idempotencyKey`, so it never double-reserves.
- **Personal page:** a link to the registry that carries the personal identity. The token must never sit in a URL the
  guest might share: keep it in sessionStorage, or post it through the route handler.
- **Dashboard → Registry tab:**
  - items with add, edit, delete, reorder (up/down buttons are fine), hide, quantity, price in rupees (stored as paise), image URL with a preview, and shop link;
  - reservations per item with the guest's name and contact, "Mark delivered" and "Cancel reservation" (with confirmation);
  - summary numbers;
  - turning `gifts.physical` on or off here, with a plain explanation.
- Tests: price formatting (₹ with Indian digit grouping), the form and its payloads, token storage, error mapping, and the live list's states.

## Android
None.
