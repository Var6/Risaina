# Stage 10 contract: photos, invitations, link checks and the embed widget

Main spec: `2026-12-05-events-registry.md` §3 (`celebrationMedia`, `cover`, `invitation`) and D8 step 10.
Free tier only (D7): R2 (zero egress), Render free, Vercel Hobby. No new paid service, no image CDN, no Vercel image optimisation for user media.

## Decisions for this stage
- **Uploads go through the website's server**, like the stage 7 QR (a Next route handler PUTs to the signed URL). The bucket keeps **no CORS**.
  - Vercel caps a request body at 4.5 MB. So images are **≤ 3 MB** (the browser shrinks them first) and PDFs **≤ 4 MB**.
  - The main spec's 10 MB PDF cap is lowered to fit this; R2_SETUP.md stays "no CORS".
- **External links are stored, never downloaded or re-hosted.** The link check sends a HEAD request (or `GET` with `Range: bytes=0-0`) and reads only the status and headers.
- **Thumbnails are made in the browser** (long edge ≤ 640 px, ≤ 300 KB) and uploaded with the full image (long edge ≤ 2560 px). Guests on mobile data see thumbnails in grids and the full image only in the lightbox.
- Photos on a published site are public to anyone with the link. The UI says so where photos are added.

## Server

### 1. `celebrationMedia` extended (the collection exists since stage 7; `r2Key` is already optional)
New optional fields; never `required`, patterns not enums:
- `kind`: `upload | external`.
- `url`: https only, ≤ 2000 characters, external only.
- `type`: `image | pdf | link`.
  - `link` means an external page, for example a Google Photos album or a Canva invitation.
  - `pdf` is allowed only for invitations.
- `album`: `cover | gallery | invitation | album_link | registry | goal | upi_qr`.
- `eventId`: invitations only.
- `ownerRef`: the registry item or goal id, for `registry` and `goal` only.
- `caption`: ≤ 300.
- `order`.
- `width` and `height`: from the browser, for layout.
- `thumbR2Key` and `thumbSizeBytes`.
- Indexes: `{celebrationId, album, order}` and `{celebrationId, eventId}`.

### 2. Limits, checked in the service with clear error codes
| Limit | Value | Error |
|---|---|---|
| Gallery items | ≤ 60 per site, uploads and external images together | `409 media_limit` |
| Album links | ≤ 10 per site | `409 media_limit` |
| Invitation items | ≤ 6 per event | `409 media_limit` |
| Cover | 1; a new cover replaces the old one, whose object is deleted | – |
| Registry items and goals | 1 image each | – |
| Uploaded bytes | ≤ 150 MB per celebration (ready uploads plus thumbs; pending uploads count while pending) | `409 storage_full` |
| Images | `image/jpeg`, `image/png` or `image/webp`, ≤ 3 MB | `415` / `413` |
| PDFs | ≤ 4 MB, invitation album only | `415` / `413` |

The server checks the stored object's size on complete. A wrong size → `422 upload_mismatch`, and the object is deleted.

### 3. Owner routes (owner or partner via `CelebrationAccess`; others get 404). All writes bump `celebration.version` where they change a celebration field.
| Method & path | Body | Response |
|---|---|---|
| POST `/celebrations/:id/media/uploads` | `{album, contentType, size, width?, height?, eventId?, ownerRef?, caption?, thumb?: {contentType, size}}` | `{mediaId, uploadUrl, headers, thumbUploadUrl?, thumbHeaders?}`; the row is `pending` |
| POST `/celebrations/:id/media/:mediaId/complete` | – | owner media DTO; checks both objects, sets `ready`, attaches it (see 4) |
| POST `/celebrations/:id/media/external` | `{album, url, type, caption?, eventId?, ownerRef?}` | owner media DTO, attached at once; a link check is queued |
| GET `/celebrations/:id/media?album=&eventId=` | – | `{items: [owner media DTO]}` in order |
| PATCH `/celebrations/:id/media/:mediaId` | `{caption?}` | owner media DTO |
| PUT `/celebrations/:id/media/order` | `{album, eventId?, ids}` | `{items}`; `ids` must be exactly that album's ready items, else `400 validation_failed` |
| DELETE `/celebrations/:id/media/:mediaId` | – | 204; detaches it everywhere, deletes object and thumb |
| POST `/celebrations/:id/media/:mediaId/check` | – | owner media DTO with a fresh `linkCheck`; at most 1 per item per minute (`429`) |
| GET `/celebrations/:id/link-checks` | – | `{items: [{url, where: 'cover'|'gallery'|'invitation'|'album_link'|'registry'|'goal'|'venue', label, status, checkedAt}]}`: every external link the site uses, for the couple's "Links to fix" list |

- **Owner media DTO:** `{id, album, kind, type, url (signed GET for uploads, the link for external), thumbUrl|null, caption, width, height, eventId, ownerRef, order, sizeBytes, linkCheck: {status, httpStatus, checkedAt}|null, createdAt}`.

### 4. Attaching media
- **Cover:** `celebration.cover = {mediaId}|null` (absent reads as null). Completing or adding a `cover` item sets it and deletes the previous cover item. `PATCH /celebrations/:id {cover: null}` goes back to the template's own artwork (the item is deleted).
- **Event invitation:** `event.invitation = {mode: 'template'|'media', mediaIds}`; absent reads as `template`.
  - Items are `celebrationMedia` with `album: 'invitation'` and that `eventId` (upload image, upload PDF, external image, or external `link`).
  - The event PATCH accepts `invitation.mode`. `mode: 'media'` with no ready items → `409 invitation_empty`.
  - `mediaIds` follows the album order. Delete and reorder keep it in sync.
- **Registry items and goals:** a new optional `imageMediaId`, so the image is an upload or the existing external `imageUrl`, never both.
  - Setting one clears the other. Deleting the item or goal deletes its media.
- **Delete paths:**
  - Deleting a celebration or the owner's account removes every row and object, thumbs included (extend `repo.ts`).
  - Deleting an event removes its invitation media.
  - The existing cleanup of `pending` rows older than 24 h covers all albums.

### 5. Link checks (`backend/src/lib/link-check.ts`), SSRF-safe
- Only `https:` on port 443, with no credentials in the URL.
- Resolve DNS first. Reject loopback, private, link-local, CGNAT, multicast, unspecified, IPv6 ULA and site-local, and IPv4-mapped forms of all of these.
  - Connect to the vetted address (pin it with a custom `lookup` on `https.request`, so a second DNS answer can't swap it).
  - Send SNI and Host as the original name.
- At most 3 redirects, each re-checked by the same rules. 5 s total timeout. The body is never read (destroy the socket after headers). Use a fixed User-Agent `RisainaLinkCheck/1.0`. Send no cookies or referrer.
- **Status:**
  - `ok`;
  - `broken`: 4xx, 5xx, DNS failure or timeout;
  - `not_image`: an image item whose `content-type` isn't `image/*`. A Google Drive or Photos page link added as a picture lands here;
  - `blocked`: failed the address rules;
  - `unchecked`.
  - A HEAD answered with 405 or 501 is retried once as a ranged GET.
- **When:**
  - On add or URL change, after the response (never blocking it).
  - Again by the existing cleanup worker: each external link at most once per 24 h, ≤ 25 per tick, 4 at a time.
- **Where the results live:**
  - Media items store `linkCheck` on the row.
  - Other URLs (registry `imageUrl` and `productUrl`, goal `imageUrl`, venue `mapUrl`) go in a small `linkChecks` collection, unique `{celebrationId, urlHash}`: `{url, status, httpStatus, checkedAt, nextCheckAt}`. Rows for URLs the site no longer uses are removed by the worker.
- **Public effect:** an external *image* with status `broken`, `not_image` or `blocked` is left out of public DTOs. A cover falls back to the template. Links (`link` items, product URLs, maps) are always shown; only the couple sees the warning.
- Tests use a local HTTPS server or an injected resolver and requester. No real network in tests.

### 6. Public DTOs (published sites only; nothing private; signed URLs 7 days)
- **`GET /public/c/:slug`** and the personal route gain:
  - `cover: {url, thumbUrl, width, height} | null`;
  - `gallery: [{id, url, thumbUrl, caption, width, height}]` (in order);
  - `albumLinks: [{title: caption, url}]`.
- **Each public event** gains `invitation: {mode, items: [{type, url, thumbUrl, caption, width, height}]}`. Template mode has `items: []`.
- Registry and goal public DTOs set `imageUrl` from the upload when present (signed), so web clients need no change for those.
- Keep `Cache-Control` as stage 9 (public pages `public, max-age=60, s-maxage=300`).
- Extend `backend/test/public-privacy.test.ts` fixtures with media of every album. Check no `r2Key`, `uploadedBy`, `sizeBytes` or `linkCheck` appears publicly.

### 7. Docs
- Update `docs/API.md` and OpenAPI.
- Update `docs/R2_SETUP.md`: new key prefixes `celebrations/{id}/{album}/{mediaId}.{ext}` and `…/{mediaId}.thumb.{ext}`.
- Update `backend/public/legal/privacy.html`, then sync with `node web/scripts/sync-legal.mjs`:
  - photos the couple adds to a published site are visible to anyone with the link;
  - external images load from the host the couple chose, which then sees the guest's IP address;
  - Risaina's server checks those links without downloading them.
  - The owner reviews this text.

## Website
- **New dashboard tab "Photos"**, between Design and Registry or wherever it reads best:
  - cover: the template artwork, an upload, or an external image URL, with a preview;
  - gallery: upload several, add by URL, caption, drag or arrow-button reorder (keyboard accessible), delete;
  - album links ("Full album on Google Photos" and so on);
  - each external item shows its link-check badge with "Check again".
  - Copy: "Anyone with your site link can see these photos."
- **Upload route handler** like `gifts/upi-qr/route.ts`: same-origin check, type sniffing, size caps, server-to-server PUT of the image and thumb.
  - In the browser, before upload: shrink the image (canvas, no library, long edge ≤ 2560 px, ≤ 3 MB), make the thumb, and read the width and height.
  - Several files upload one after another with per-file progress and error rows.
- **Events editor:** an "Invitation" section where the mode is the design template or your own invitation.
  - Your own invitation means upload images or a PDF, or add an image or page link. Up to 6, reorderable.
- **Registry and goal editors:** "Upload a picture" alongside the existing image URL field.
- **"Links to fix" card** on the Overview (only when there are any), from `GET /link-checks`, each row linking to where to fix it.
- **Classic template** (and `InvitationView`):
  - cover photo in the hero;
  - gallery grid of thumbs with a lightbox (no library: focus trap, Esc, arrows and swipe; `loading="lazy"`; width and height set to avoid layout shift);
  - album link buttons;
  - event invitation (images inline; a PDF as an "Open the invitation (PDF)" link; a `link` as a button).
  - Show the first 9 photos on the site page with "See all photos" opening `/{slug}/photos`.
  - All external `<img>` and `<a>` use `referrerPolicy="no-referrer"`, and links use `rel="noopener noreferrer"`.
  - Use plain `<img>`, not `next/image`, for user media.
- **Embed widget:** `/{slug}/embed` (and `?event={eventSlug}`). It's a compact card: names, the next event's date and place, a live countdown, and a "View the invitation and RSVP" button opening the site in a new tab.
  - It works in light and dark (`?theme=`), has no cookies and carries no guest data. An unpublished site → 404.
  - **Only this route** may be framed: replace `X-Frame-Options: DENY` with `Content-Security-Policy: frame-ancestors *` for it. Every other route keeps DENY. Test the headers config.
  - Mark it `noindex`.
- **Share and embed snippets** (Overview's share area or a "Share" panel): copy buttons for the site link, the WhatsApp message, the iframe snippet, and a downloadable QR code (PNG and SVG via the existing `qrcode-generator`) for printed cards. Reuse what `ShareButtons`/`ShareBar` already do.
- **Tests:**
  - resize and thumb maths;
  - upload route handler (type, size, origin);
  - media list reducers and reorder;
  - template rendering of cover, gallery and invitation modes (including broken links left out by the server);
  - the embed headers;
  - snippet text.
- Copy rules as before:
  - plain words;
  - never imply Risaina handles money;
  - no pricing.

## Android
None in this stage. The app opens the website dashboard for these features.
