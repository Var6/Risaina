// Copies the privacy policy, terms and account-deletion pages from the backend (the one source of truth,
// backend/public/legal) into web/public/legal, filling in the developer name and contact the same way the
// server does. next.config.ts rewrites /privacy, /terms and /delete-account to these files.
// Run after changing a legal page, then commit the result:  node web/scripts/sync-legal.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const routes = readFileSync(new URL('backend/src/modules/legal/routes.ts', root), 'utf8');
const developerName = routes.match(/developerName:\s*'([^']+)'/)?.[1];
const email = routes.match(/email:\s*'([^']+)'/)?.[1];
if (!developerName || !email) throw new Error('Could not read LEGAL_CONTACT from backend/src/modules/legal/routes.ts');

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

mkdirSync(new URL('web/public/legal/', root), { recursive: true });
for (const file of ['privacy.html', 'terms.html', 'delete-account.html']) {
  const html = readFileSync(new URL(`backend/public/legal/${file}`, root), 'utf8')
    .replaceAll('{{DEVELOPER_NAME}}', escape(developerName))
    .replaceAll('{{CONTACT_EMAIL}}', escape(email))
    .replace('</head>', '<link rel="icon" href="/favicon.ico" sizes="48x48">\n</head>');
  writeFileSync(new URL(`web/public/legal/${file}`, root), html);
  console.log(`web/public/legal/${file}`);
}
