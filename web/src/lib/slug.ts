/**
 * Celebration and event slugs, exactly as the stage 1 contract defines them
 * (docs/specs/2026-12-05-stage1-contract.md, "Slugs"). The server is the authority; these checks only give
 * instant feedback and keep reserved paths from ever reaching the public `/[slug]` route.
 */

/** 3–50 characters, lowercase letters, digits and dashes, no dash at either end. */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/;
export const SLUG_MIN = 3;
export const SLUG_MAX = 50;

/**
 * Paths that can never be a celebration slug. The one shared list for the website: the public route
 * refuses these before calling the API, and the forms flag them as you type. Keep in step with the contract.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'api',
  'dashboard',
  'signin',
  'signup',
  'signout',
  'join',
  'i',
  'c',
  'e',
  'p',
  'embed',
  'assets',
  'static',
  'admin',
  'app',
  'www',
  'help',
  'about',
  'privacy',
  'terms',
  'delete-account',
  'play',
  'support',
  'blog',
  'legal',
  'robots.txt',
  'sitemap.xml',
  'favicon.ico',
  'well-known',
  '_next',
  'new',
  'settings',
  'account',
  'login',
  'logout',
  'register',
  'auth',
  // Stage 11: the website's "Coming soon" design previews (/templates/{id}).
  'templates',
]);

export type SlugProblem = 'empty' | 'too_short' | 'too_long' | 'invalid_chars' | 'edge_dash' | 'double_dash' | 'reserved';

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug.toLowerCase());
}

/** Why a slug can't be used, or null when it is well formed (availability is the server's call). */
export function slugProblem(slug: string, { reserved = true }: { reserved?: boolean } = {}): SlugProblem | null {
  if (slug.length === 0) return 'empty';
  if (slug.length < SLUG_MIN) return 'too_short';
  if (slug.length > SLUG_MAX) return 'too_long';
  if (!/^[a-z0-9-]+$/.test(slug)) return 'invalid_chars';
  if (slug.startsWith('-') || slug.endsWith('-')) return 'edge_dash';
  if (slug.includes('--')) return 'double_dash';
  if (!SLUG_PATTERN.test(slug)) return 'invalid_chars';
  if (reserved && isReservedSlug(slug)) return 'reserved';
  return null;
}

export function isValidSlug(slug: string, options?: { reserved?: boolean }): boolean {
  return slugProblem(slug, options) === null;
}

export const SLUG_PROBLEM_TEXT: Record<SlugProblem, string> = {
  empty: 'Choose a web address.',
  too_short: 'Use at least 3 characters.',
  too_long: 'Use 50 characters or fewer.',
  invalid_chars: 'Use only lowercase letters, numbers and dashes.',
  edge_dash: 'Start and end with a letter or number.',
  double_dash: 'Use single dashes only.',
  reserved: 'That address is reserved. Try another.',
};

/** Turns any text into slug characters: "Aanyā & Kabir!" → "aanya-kabir". May still be too short. */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '');
}

/** The slug the server would derive from the partner names ("aanya-kabir"), or '' when there is too little. */
export function slugFromNames(a: string, b: string): string {
  const slug = slugify([a, b].filter((s) => s.trim()).join(' '));
  return slug.length >= SLUG_MIN ? slug : '';
}

/** Cleans what someone types into the slug field without fighting them mid-word (keeps a trailing dash). */
export function normalizeSlugInput(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+/, '')
    .slice(0, SLUG_MAX);
}
