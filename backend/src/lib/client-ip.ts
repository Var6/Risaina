import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';

/** The visitor's IP, set by the website's server when it calls the API for a guest. */
export const CLIENT_IP_HEADER = 'x-risaina-client-ip';
/** Proves the request came from the website's server: it must equal WEB_PROXY_SECRET. */
export const PROXY_SECRET_HEADER = 'x-risaina-proxy';

function sameSecret(sent: string, secret: string): boolean {
  // Hash both sides first so the comparison takes the same time whatever the lengths.
  const a = createHash('sha256').update(sent, 'utf8').digest();
  const b = createHash('sha256').update(secret, 'utf8').digest();
  return timingSafeEqual(a, b);
}

function single(value: string | string[] | undefined): string | null {
  return typeof value === 'string' ? value.trim() : null;
}

/**
 * The IP that per-IP rate limits key on.
 *
 * The website (Next.js on Vercel) calls the API from its own server, so without help every guest
 * would share the website's IP. When `WEB_PROXY_SECRET` is set, a request that carries
 * `X-Risaina-Proxy: <secret>` may name the visitor in `X-Risaina-Client-IP`; anyone else's
 * `X-Risaina-Client-IP` is ignored. Without the secret, or when the header is missing, malformed
 * or unproven, this is `req.ip` exactly as before (Fastify's trustProxy rules).
 */
export function clientIp(req: FastifyRequest, webProxySecret: string | null): string {
  if (webProxySecret) {
    const sent = single(req.headers[PROXY_SECRET_HEADER]);
    if (sent !== null && sameSecret(sent, webProxySecret)) {
      const forwarded = single(req.headers[CLIENT_IP_HEADER]);
      if (forwarded && isIP(forwarded) !== 0) return forwarded;
    }
  }
  return req.ip;
}
