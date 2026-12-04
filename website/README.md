# risaina.app

The public website: a static site (plain HTML and CSS, no build step), hosted on Vercel under the
domain risaina.app.

- `index.html`, `styles.css`: the home page. Colours and type follow the app's design system.
- `privacy/`, `terms/`, `delete-account/`: copies of the server's legal pages. The source of truth is
  `backend/public/legal/`; after changing a page there, run `node website/scripts/sync-legal.mjs` and commit.
- `.well-known/assetlinks.json`: lets Android open risaina.app links in the app (Android App Links), signed
  with the Play app-signing key and the upload key.
- `vercel.json`: clean URLs, www → apex redirect, `/play` → the Play listing, security headers.

Deploy: `cd website && vercel deploy --prod` (project `risaina-web`).
