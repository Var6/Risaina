/**
 * Reads the `exp` claim of an access token WITHOUT verifying it. Only used to decide when to refresh;
 * the backend verifies every token it receives.
 */
export function accessTokenExpiresAt(token: string | undefined): number | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const json = JSON.parse(base64UrlDecode(parts[1])) as { exp?: unknown };
    return typeof json.exp === 'number' && Number.isFinite(json.exp) ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** True when there is no usable access token, or it expires within `leewayMs`. */
export function needsRefresh(token: string | undefined, now: number, leewayMs: number): boolean {
  if (!token) return true;
  const exp = accessTokenExpiresAt(token);
  // An unreadable token is left to the backend; a 401 then triggers the single refresh.
  if (exp === null) return false;
  return exp - now <= leewayMs;
}

function base64UrlDecode(input: string): string {
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
