# Stage 1 contract: celebrations and their events (server ⇄ website)

All routes are under `/api/v1`, take JSON, and use the existing error envelope
`{error: {code, message, details?}}`. Ids are 24-hex. Times are ISO strings.

## Types
```
Celebration = {
  id, ownerUserId, role: 'owner'|'partner',          // role is the caller's
  slug, title, partnerNames: {a, b}, story: string|null,
  status: 'draft'|'published'|'archived',
  templateId: string,                                 // 'classic' (placeholder default) until the reference design lands
  templateSettings: object,                           // free-form, per template; {} by default
  personalLinks: boolean,                             // default false
  presence: {enabled: boolean, message: string|null}, // default {false, null}
  gifts: {money: boolean, physical: boolean},         // default {false, false}
  timeZone: string,                                   // IANA, default 'Asia/Kolkata'
  publishedAt: string|null, version: number, createdAt, updatedAt
}
CelebrationEvent = {
  id, celebrationId, slug, kind: string,              // engagement|haldi|mehendi|sangeet|wedding|reception|anniversary|honeymoon|custom (open set)
  title, description: string|null,
  startsAt: string, endsAt: string|null,
  venue: {name: string|null, address: string|null, mapUrl: string|null},
  schedule: [{time: 'HH:mm', title, note: string|null}],   // max 30
  dressCode: string|null,
  rsvpOpen: boolean, rsvpDeadline: string|null,
  order: number, version: number, createdAt, updatedAt
}
```

## Slugs
- Pattern `^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$` (3–50 chars, no leading/trailing dash, no `--`).
- Celebration slugs are unique across the site. Event slugs are unique within their celebration.
- Reserved celebration slugs: `api dashboard signin signup signout join i c e p embed assets static admin app www help about privacy terms delete-account play support blog legal robots.txt sitemap.xml favicon.ico well-known _next new settings account login logout register auth`.
- When no slug is sent, the server derives one from the partner names (`aanya-kabir`, then `aanya-kabir-2`, …). An event's slug defaults from its kind (`haldi`, `wedding-2`, …).
- An error `409 {code:'slug_taken'}` includes `details.suggestion`.

## Access
- A user may manage a celebration when they are its owner, or the owner is the other member of the user's active couple.
- Anyone else gets 404 (not 403), so ids leak nothing.
- Only the owner may delete. Either partner may edit and publish.

## Routes (signed in: `authenticate`; the couple is not required)
| Method & path | Body | Response |
|---|---|---|
| GET `/celebrations` | – | `{items: Celebration[]}` (mine and my partner's, newest first) |
| GET `/celebrations/slug-available?slug=` | – | `{available, suggestion?}` (400 if the pattern fails, `available:false` if reserved) |
| POST `/celebrations` | `{title, partnerNames:{a,b}, slug?, timeZone?, story?}` | 201 `{celebration}` |
| GET `/celebrations/:id` | – | `{celebration, events: CelebrationEvent[]}` (events sorted by `order`, then `startsAt`) |
| PATCH `/celebrations/:id` | any of `{title, partnerNames, slug, story, personalLinks, presence, gifts, timeZone, templateId, templateSettings}` plus optional `expectedVersion` | `{celebration}`. A stale `expectedVersion` gives 409 `version_conflict` with `details.celebration`. |
| POST `/celebrations/:id/publish` | – | `{celebration}`. Needs at least one event, else 422 `{code:'no_events'}`. Sets `publishedAt` once. |
| POST `/celebrations/:id/unpublish` | – | `{celebration}` (back to draft) |
| DELETE `/celebrations/:id` | – | 204. Owner only. Deletes its events too. |
| POST `/celebrations/:id/events` | `{kind, title, startsAt, description?, endsAt?, venue?, schedule?, dressCode?, slug?, rsvpOpen?, rsvpDeadline?}` | 201 `{event}` |
| PATCH `/celebrations/:id/events/:eventId` | any field above, plus `expectedVersion?` | `{event}` |
| DELETE `/celebrations/:id/events/:eventId` | – | 204 |
| PUT `/celebrations/:id/events/order` | `{ids: string[]}` (every event id exactly once) | `{events}` |

## Public (no account; published only; anything else gives 404 `not_found`)
| GET `/public/c/:slug` | `{celebration: PublicCelebration, events: PublicEvent[]}` |
| GET `/public/c/:slug/:eventSlug` | `{celebration: PublicCelebration, event: PublicEvent}` |

- `PublicCelebration` = `{slug, title, partnerNames, story, templateId, templateSettings, presence, gifts, timeZone, publishedAt}`. It has no ids, owner or version.
- `PublicEvent` = `{slug, kind, title, description, startsAt, endsAt, venue, schedule, dressCode, rsvpOpen, rsvpDeadline}`.
- Public routes set `Cache-Control: public, max-age=60, s-maxage=300`.

## Limits
- At most 20 celebrations per owner and 30 events per celebration (409 `limit_reached`).
- A write rate limit per user: `RATE_LIMIT_CELEBRATION_WRITES_PER_MIN`, default 120.
- Text limits: title ≤ 120, names ≤ 60, story ≤ 4000, description ≤ 4000, venue fields ≤ 300, `mapUrl` must be `https://` and ≤ 2000.
