export const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.risaina.app';
export const CONTACT_EMAIL = 'rk.remo12345@gmail.com';

/** The public origin, e.g. https://risaina.app (no trailing slash). */
export function siteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'https://risaina.app';
  return raw.replace(/\/+$/, '');
}

/** The host shown in public links ("risaina.app"). */
export function siteHost(): string {
  try {
    return new URL(siteUrl()).host;
  } catch {
    return 'risaina.app';
  }
}

/** A same-site path to go to after signing in, or the dashboard. Rejects anything that could leave the site. */
export function safeNextPath(next: string | null | undefined, fallback = '/dashboard'): string {
  if (!next || typeof next !== 'string') return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  if (/[\r\n]/.test(next)) return fallback;
  if (next.startsWith('/api/')) return fallback;
  return next;
}
