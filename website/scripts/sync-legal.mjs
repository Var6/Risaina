// Copies the privacy policy, terms and account-deletion pages from the backend (the one source of truth,
// backend/public/legal) into the website, filling in the developer name and contact the same way the server
// does. Run after changing a legal page:  node website/scripts/sync-legal.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const routes = readFileSync(new URL('backend/src/modules/legal/routes.ts', root), 'utf8');
const developerName = routes.match(/developerName:\s*'([^']+)'/)[1];
const email = routes.match(/email:\s*'([^']+)'/)[1];
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

for (const [file, dir] of [['privacy.html', 'privacy'], ['terms.html', 'terms'], ['delete-account.html', 'delete-account']]) {
  const html = readFileSync(new URL(`backend/public/legal/${file}`, root), 'utf8')
    .replaceAll('{{DEVELOPER_NAME}}', escape(developerName))
    .replaceAll('{{CONTACT_EMAIL}}', escape(email))
    .replace('</head>', '<link rel="icon" type="image/png" href="/assets/favicon-48.png">\n</head>');
  mkdirSync(new URL(`website/${dir}/`, root), { recursive: true });
  writeFileSync(new URL(`website/${dir}/index.html`, root), html);
  console.log(`website/${dir}/index.html`);
}
