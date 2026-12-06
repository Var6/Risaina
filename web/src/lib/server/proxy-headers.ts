import 'server-only';

/**
 * Proves to the API that a visitor IP really comes from this website (stage 3 contract, "Real visitor IP").
 *
 * The website already forwards the visitor's IP in X-Forwarded-For, but anyone calling the API directly can
 * set that header too. When WEB_PROXY_SECRET is set (the same value on Render and Vercel), every server-side
 * call also carries `X-Risaina-Client-IP` and `X-Risaina-Proxy: <secret>`, and the API trusts only that IP.
 *
 * The secret is a server-only environment variable (no NEXT_PUBLIC_ prefix), and this module is
 * `server-only`, so it can never be bundled for the browser.
 */

export const CLIENT_IP_HEADER = 'x-risaina-client-ip';
export const PROXY_SECRET_HEADER = 'x-risaina-proxy';

/** The configured secret, or null when unset or blank. */
export function webProxySecret(env: Record<string, string | undefined> = process.env): string | null {
  const secret = env.WEB_PROXY_SECRET?.trim();
  return secret ? secret : null;
}

/** Headers to add to one API request: none without a secret, or without a visitor IP to vouch for. */
export function proxyHeaders(clientIp: string | null | undefined, secret: string | null = webProxySecret()): Record<string, string> {
  const ip = clientIp?.trim();
  if (!secret || !ip) return {};
  // A header value can't hold line breaks; an IP never has them, so anything odd is dropped.
  if (/[\r\n]/.test(ip) || ip.length > 100) return {};
  return { [CLIENT_IP_HEADER]: ip, [PROXY_SECRET_HEADER]: secret };
}
