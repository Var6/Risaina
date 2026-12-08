/**
 * Addresses of celebrations (`risaina.app/{slug}`) and their events (`risaina.app/{slug}/{eventSlug}`).
 * 3–50 characters of a–z, 0–9 and single dashes, starting and ending with a letter or digit.
 */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/;
export const SLUG_MAX = 50;

export function isValidSlug(s: string): boolean {
  return SLUG_PATTERN.test(s) && !s.includes('--');
}

/**
 * Celebration slugs the website needs for its own pages (and a few that could never be one, kept so
 * the list matches the contract). Event slugs live under a celebration and are not checked here.
 */
export const RESERVED_CELEBRATION_SLUGS: ReadonlySet<string> = new Set([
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

export function isReservedCelebrationSlug(s: string): boolean {
  return RESERVED_CELEBRATION_SLUGS.has(s);
}

/**
 * Event slugs that would clash with the website's pages under a celebration (`risaina.app/{slug}/registry`,
 * and since stage 10 `/{slug}/photos` and `/{slug}/embed`, …). An explicit one is 400 validation_failed
 * (reserved address) on create and PATCH; a derived one is numbered (`photos-2`).
 */
export const RESERVED_EVENT_SLUGS: ReadonlySet<string> = new Set([
  'registry',
  'gifts',
  'rsvp',
  'i',
  'embed',
  'photos',
  'gallery',
  'guests',
  'admin',
]);

export function isReservedEventSlug(s: string): boolean {
  return RESERVED_EVENT_SLUGS.has(s);
}

/**
 * Lowercase a–z/0–9 words joined by single dashes. Accents are dropped ('Zoë' → 'zoe'); letters
 * outside Latin (Devanagari, …) have no ASCII form and vanish, so callers need a fallback.
 */
export function slugify(text: string, maxLength = SLUG_MAX): string {
  return trimDashes(
    text
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, maxLength),
  );
}

function trimDashes(s: string): string {
  return s.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
}

/** Room left for a `-NN` suffix: a base is cut so that base + '-' + 4 digits still fits in 50. */
const BASE_MAX = SLUG_MAX - 5;

function fitBase(s: string): string {
  return trimDashes(s.slice(0, BASE_MAX));
}

/** 'Aanya' + 'Kabir' → 'aanya-kabir'. Falls back to 'celebration' when the names give < 3 characters. */
export function slugFromNames(a: string, b: string): string {
  const half = Math.floor((BASE_MAX - 1) / 2);
  const base = fitBase([slugify(a, half), slugify(b, half)].filter((p) => p.length > 0).join('-'));
  return base.length >= 3 ? base : 'celebration';
}

/** An event's default address from its kind: 'haldi' → 'haldi', 'pre_wedding' → 'pre-wedding'. */
export function slugFromKind(kind: string): string {
  const base = fitBase(slugify(kind));
  return base.length >= 3 ? base : 'event';
}

/**
 * The first free address in base, base-2, base-3, … `taken` holds every address already in use
 * that could collide (callers fetch the ones matching `^base(-\d+)?$`). `reserved` rejects
 * addresses the site keeps for itself.
 */
export function firstFree(
  base: string,
  taken: ReadonlySet<string>,
  reserved: (s: string) => boolean = () => false,
): string {
  const root = base.length > BASE_MAX ? fitBase(base) : base;
  const free = (s: string) => isValidSlug(s) && !taken.has(s) && !reserved(s);
  if (root === base && free(base)) return base;
  for (let n = 2; n < 10_000; n++) {
    const candidate = `${root}-${n}`;
    if (free(candidate)) return candidate;
  }
  // Unreachable in practice (at most 20 celebrations per owner, 30 events per celebration).
  return `${root}-${Date.now().toString(36)}`.slice(0, SLUG_MAX);
}

/** Regex source matching `base` and `base-<n>`, for fetching the addresses `firstFree` must avoid. */
export function numberedVariantsPattern(base: string): string {
  // A valid slug holds only a–z, 0–9 and '-', none of which is special in a regex outside a class.
  const root = base.length > BASE_MAX ? fitBase(base) : base;
  return `^(?:${base}|${root}-\\d+)$`;
}
