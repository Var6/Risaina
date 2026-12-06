# Stage 4 contract: the placeholder default template and the template registry

Owner decisions:
- **D2:** there is one default template. Premium templates show as locked previews marked "Coming soon", with no prices.
- **D3:** the default template is a placeholder until the owner's reference design arrives. Swapping it in must need no
  database or logic change.

So this stage makes the template system solid and the placeholder pleasant, but does **not** invent a final design.
Premium previews are stage 11. The registry only has to support `tier` now.

What exists already:
- `backend/src/modules/celebrations/templates.ts` holds the server registry (`classic`, free), and `templateSettings` is
  free-form but bounded.
- `web/src/templates/index.tsx` and `classic/ClassicTemplate.tsx` render one `InvitationView`, built in `web/src/lib/invitation.ts`.

## Server (small, additive)
- Settings for `classic` are validated when `templateId` is `classic`, which is the current or patched id:
  - `accent`: one of `rose marigold emerald royal plum slate`;
  - `headingStyle`: `serif` or `sans`;
  - `showCountdown`: boolean;
  - `showSchedule`: boolean.
  - Every key is optional; missing keys fall back to the template's defaults on the website.
  - Unknown keys are kept, so an older server doesn't reject a newer website. The existing size, depth and key bounds still apply.
  - A known key with a wrong value answers `400 validation_failed` with `details[].path` such as `/templateSettings/accent`.
  - Keep this in `templates.ts` as a per-template Zod schema in the registry, so adding a template stays a change in one place.
- `GET /templates` (signed in) returns `{items: [{id, tier, selectable}]}`, so the app and website can ask the server what it accepts.
- Tests for each rule. Update docs/API.md and OpenAPI.

## Website
- **Registry:** `web/src/templates/registry.ts` lists manifests. Each template folder has a `manifest.ts` with:
  - `id`, `name`, `tier: 'free' | 'premium'`, `description`;
  - `defaults` (its settings);
  - a Zod `settingsSchema` matching the server's;
  - `previewImage?` (stage 11 adds premium previews).
  - `index.tsx` renders by id through the registry, with an unknown id falling back to the default.
  - A `resolveSettings(templateId, raw)` merges stored settings over the defaults and drops invalid values, so a bad
    stored value never breaks a public page.
  - `InvitationView` gains `settings` (the resolved settings).
- **Placeholder `classic`, polished but clearly a placeholder:**
  - Accent palettes for the six values, chosen for good contrast (WCAG AA for text on its background), and the serif or sans heading.
  - `showCountdown` and `showSchedule` are respected.
  - A tidy layout from 360 px wide to desktop, printable (print CSS hides the share bar), and `prefers-reduced-motion` respected.
  - All of it sits in the template folder: no template styling leaks into pages or lib.
  - Fonts: use `next/font` with at most one serif and one sans from Google Fonts, self-hosted at build time (free), or system stacks.
- **Dashboard → Design** (a third tab next to Overview and Guests):
  - Template cards from the registry, with `classic` selected. Premium entries are skipped until stage 11.
  - Controls for the settings (accent swatches as a radio group, the heading style, two switches).
  - A **live preview** rendering the same template component with the site's real InvitationView and the unsaved
    settings, so templates must stay client-renderable: no server-only imports.
  - "Save design" sends `PATCH {templateSettings, expectedVersion}`, with a version-conflict message like Settings.
- **Owner preview of an unpublished site:** `/dashboard/[id]/preview` renders the full invitation from the owner's data,
  with a "Preview: guests can't see this until you publish" banner. It's `noindex`, never cached, and only for the owner or partner.
  - Link to it from Overview ("Preview") and from Design ("Open full preview").
  - It works for drafts and published sites alike, and doesn't touch the public routes.
- Tests: registry and `resolveSettings` (defaults, invalid values dropped, unknown keys ignored), manifest and server
  schema agreement on the allowed values, the palettes' contrast ratios, Design form behaviour, and the preview page's access.

## Out of scope
- Premium previews (stage 11).
- Cover images, uploads and invitation modes (stage 10).
- The real reference design (when the owner provides it).
