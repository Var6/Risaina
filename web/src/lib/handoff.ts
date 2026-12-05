/**
 * App → website handoff (stage 2 contract): the app opens `/auth/handoff?code=…&next=/dashboard/…`.
 * The code comes from POST /auth/web-handoff: 32 random bytes in base64url, always 43 characters.
 */

const HANDOFF_CODE = /^[A-Za-z0-9_-]{43}$/;

export function isHandoffCode(code: string | null | undefined): code is string {
  return typeof code === 'string' && HANDOFF_CODE.test(code);
}

export const HANDOFF_FALLBACK = '/dashboard';

/**
 * Where to go after a handoff: a same-site path under /dashboard, or /dashboard itself. Anything else
 * (other sites, protocol-relative URLs, backslashes, control characters, `..` that would climb out of
 * /dashboard, other parts of the site) falls back to /dashboard. Returns the browser-normalised path.
 */
export function safeHandoffNext(next: string | null | undefined): string {
  if (typeof next !== 'string' || next.length === 0 || next.length > 512) return HANDOFF_FALLBACK;
  if (!next.startsWith('/') || next.startsWith('//')) return HANDOFF_FALLBACK;
  // Browsers treat "\" as "/" in http(s) URLs; whitespace and control characters have no place here.
  if (/[\\\s\u0000-\u001f\u007f]/.test(next)) return HANDOFF_FALLBACK;
  let url: URL;
  try {
    url = new URL(next, 'https://handoff.invalid');
  } catch {
    return HANDOFF_FALLBACK;
  }
  if (url.origin !== 'https://handoff.invalid') return HANDOFF_FALLBACK;
  // The parser has resolved "." and ".." (including %2e forms), so this is where the browser would land.
  if (url.pathname !== '/dashboard' && !url.pathname.startsWith('/dashboard/')) return HANDOFF_FALLBACK;
  return `${url.pathname}${url.search}${url.hash}`;
}
