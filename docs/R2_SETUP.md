# Cloudflare R2 setup

Development runs with `STORAGE_DRIVER=local` (files under `backend/.data/storage`, signed URLs
served by the API). Production uses a private R2 bucket.

1. Cloudflare dashboard → R2 → Create bucket, e.g. `risaina-media`. Keep it **private** (no
   public access, no custom domain required).
2. R2 → Manage R2 API tokens → Create token with **Object Read & Write** scoped to that bucket.
3. Backend environment:
   ```
   STORAGE_DRIVER=r2
   R2_ACCOUNT_ID=<account id>
   R2_ACCESS_KEY_ID=<token access key>
   R2_SECRET_ACCESS_KEY=<token secret>
   R2_BUCKET=risaina-media
   R2_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
   ```
4. CORS: none needed, and none should be added. The Android app isn't a browser, and every website
   upload (the UPI QR from stage 7; the cover, gallery, invitation, gift and goal pictures and
   invitation PDFs from stage 10) goes through the website's own server: a Next route handler PUTs
   the file (and its thumbnail) to the signed URL, never a guest's or couple's browser. That is also
   why images are at most 3 MiB and PDFs at most 4 MiB (Vercel caps a request body at 4.5 MB).
   Showing them needs no CORS either (a plain `<img>` or link with a 7-day signed GET URL).
5. Lifecycle: the backend deletes objects when messages/memories/couples are deleted and cleans
   abandoned `pending` uploads after 24 h. Optionally add an R2 lifecycle rule to abort incomplete
   multipart uploads after 1 day.
6. Verify: `GET /api/v1/health` reports `storage.driver = "r2"`; upload a photo from the app and
   confirm the object under `couples/<coupleId>/photo/` in the bucket.

Object keys are always generated server-side, never taken from a client:
- chat media: `couples/{coupleId}/{category}/{mediaId}.{ext}`;
- celebration uploads: `celebrations/{celebrationId}/{album}/{mediaId}.{ext}`, where `{album}` is
  `upi_qr` (stage 7) or `cover`, `gallery`, `invitation`, `registry` or `goal` (stage 10), and `{ext}`
  is `jpg`, `png`, `webp` or (invitations only) `pdf`;
- their browser-made thumbnails (stage 10): `celebrations/{celebrationId}/{album}/{mediaId}.thumb.{ext}`.

Celebration objects (thumbs included) are deleted when an item is replaced or deleted, with its event,
gift or goal, and with the celebration or the owner's account. Uploads left `pending` for 24 h are
discarded by the cleanup worker, which also retries any object delete that failed. External links
(album links, pictures by URL) are stored as links only: nothing is downloaded into the bucket. Each
site may upload at most 150 MiB (ready uploads and thumbs, plus pending ones while pending).
