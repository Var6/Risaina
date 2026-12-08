# Stage 11 contract: premium template previews, "Coming soon"

Owner decision D2 (final):
- One default template.
- Premium templates show as **locked previews marked "Coming soon"**.
- **No subscriptions, purchases, prices, "upgrade" buttons or waitlists.**
- Selecting a premium template is rejected by the server.

Decision D3: the default (`classic`) is a placeholder that the owner's reference design will replace later.

## Server (`backend/src/modules/celebrations/templates.ts`)
- Add three premium entries to `TEMPLATES`, using the same ids as the website: `heritage`, `garden` and `minimal`.
  - Each has `tier: 'premium'` and no settings schema.
- `GET /templates` lists them as `{id, tier: 'premium', selectable: false, comingSoon: true}`. Free entries return `comingSoon: false`.
- A celebration PATCH or create with a premium `templateId` → `409 template_coming_soon`. An unknown id keeps today's error.
  - The check is in the service, so neither the website nor the app can get around it.
- Existing celebrations are untouched.
- Tests:
  - the list;
  - PATCH and create rejected with the code;
  - classic still selectable;
  - a site's stored `templateId` never becomes premium.
- Update `docs/API.md` and OpenAPI.

## Website (`web/src/templates/`)
- **Three original premium designs**, each a manifest plus a preview-only component rendering a sample `InvitationView`. They may share structure with Classic; they differ in type, colour, layout and ornament:
  - `heritage`: rich, traditional Indian wedding feel (deep maroon and gold, ornamental borders made in CSS or SVG);
  - `garden`: soft florals and pastels (simple SVG botanicals drawn in code);
  - `minimal`: modern editorial, lots of white space.
  - All artwork is original: SVG or CSS made in code. No stock or third-party images, and no copies of other wedding-site designs.
- **Registry:**
  - premium manifests sit in `TEMPLATE_MANIFESTS`;
  - `selectableTemplates()` still returns free ones only;
  - `getManifest()` never resolves a stored premium id to a premium component for a real site: it falls back to the default.
- **Dashboard → Design:**
  - the template picker shows Classic (selectable) and the three premium cards with a lock and a "Coming soon" badge;
  - each premium card has a "Preview" button. A premium card can never be picked, and nothing is sent to the server for it.
  - Copy: "More designs are coming soon." Nothing else: no price, no "upgrade", no "notify me".
- **Sample preview page** `/templates/{id}`, public:
  - it renders the design with sample couple data, never a real site's data;
  - a sticky banner says "Coming soon: you can't pick this design yet";
  - `noindex` and cacheable;
  - an unknown id gets 404.
- If the server answers `409 template_coming_soon` (an old tab), show "That design is coming soon. Your site keeps its current design."
- Tests:
  - registry: premium never selectable, a stored premium id falls back;
  - picker: premium is disabled and sends no request;
  - the preview page renders sample data and 404s unknown ids.
- `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` pass.

## Android
None. The app opens the website's Design tab.
