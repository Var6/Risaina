# Stage 9 contract: privacy enforcement and the couple's dashboard totals

Owner decision D6 (final):
- Contributors are fully anonymous to other guests: no names, no amounts, no lists.
- Progress shows only after confirmation.
- The couple sees the full history.
- **This is enforced in the server, not just hidden in the frontend.**

Every stage so far has applied it route by route. This stage proves it across the whole public surface and gives the couple one place to see everything.

## Server
1. **Contributor visibility is fixed.**
   - `celebration.contributorVisibility` is stored as `'anonymous'` on create and returned in the owner DTO.
   - PATCH rejects any other value with `400 validation_failed`. Old documents without it read as anonymous.
   - It exists so a future option can't be added by accident without a deliberate decision.
2. **Public surface audit test** (`backend/test/public-privacy.test.ts`):
   - Seed one published site with every feature on: events, guests with personal links, RSVPs, registry reservations,
     and pledges in every status.
   - Use sentinel values for every private field: guest names, phones, emails, households, notes, messages, dietary needs,
     references, amounts of single pledges, and pending sums.
   - Call **every** route under `/public/*` from a list generated from the registered Fastify routes, so a new public route
     fails the test until it is added to the list with its fixtures.
   - Check each response body has none of the sentinels, except the visitor's own data on "mine" and personal routes,
     checked separately.
   - Check `Cache-Control` (public pages `public, max-age=60, s-maxage=300`; everything personal or a write `private, no-store`),
     and that every public route has a rate limit (assert from the route config).
   - Check logs: run with a capturing logger and check that tokens, phones and emails never appear in log lines.
3. **Couple overview:** `GET /celebrations/:id/overview` (owner or partner) returns:
   ```
   { site: {status, publishedAt, slug, eventsCount, nextEvent: {title, startsAt}|null},
     guests: {total, people (sum partySizeMax), withLink, opened},
     rsvp: {responded, attendingPeople, declined, maybe, noReply},   // across events, people counted once per event
     registry: {enabled, items, totalRequired, totalReserved, totalDelivered} | null,
     money: {enabled, upiReady, confirmedPaise, pendingCount, pendingPaise} | null,
     recent: [{type: 'rsvp'|'reservation'|'pledge', at, guestName, summary}]  // newest 10, couple-only
   }
   ```
   - One aggregate per collection, run in parallel. It must stay fast at 2,000 guests: add indexes if needed.
   - `pendingCount > 0` is what the app and website use to say "3 gifts waiting for you to confirm".
4. **Push to the couple (free, FCM, content-free).** When a new pledge arrives, send the couple's devices a push with **no amount and no name**: "A money gift was recorded on your wedding website. Check your UPI app, then confirm it."
   - Reuse the existing push or outbox path and its rules. Pushes carry no private content; a tap opens the app's Wedding website screen.
   - At most one push per celebration per 10 minutes (coalesce).
   - No push for RSVPs or reservations in this stage. Their totals appear on the overview.
5. Update docs/API.md and OpenAPI.

## Website
- **Overview tab becomes the couple's home for the site:**
  - totals cards (guests and opened links, replies and attending people, registry reserved/needed, money confirmed and pending);
  - a **"Next steps" checklist**: add your events, choose a design, publish, share your link, add guests, turn on gifts, set up UPI. Each step links to its tab and ticks itself from real data.
  - **"Waiting for you"**: pending pledges to confirm, linking to Money gifts;
  - recent activity: the newest 10, couple-only.
- Copy never implies Risaina handles money.
- Tests for the checklist logic and the totals formatting.

## Android
- On the Wedding website screen, each site card shows one line from the overview, for example "42 attending · 3 gifts to confirm".
  If the server is older (404), it shows nothing extra.
- The new pledge push opens the Wedding website screen. Check how pushes route today (deep links and the notification channel)
  and add a `wedding` route without touching the uncluttered Home.
- Unit tests for parsing and the line text.
