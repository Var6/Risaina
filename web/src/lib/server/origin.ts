/**
 * CSRF check for route handlers that change state: the browser's Origin header must be this site.
 * Accepts the configured NEXT_PUBLIC_SITE_URL and the host the request arrived on (preview deployments,
 * localhost). A cross-site page can't forge Origin, and requests without one are refused.
 * (Server actions get the same check from Next.js itself.)
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin || origin === 'null') return false;
  return allowedOrigins(request).has(origin);
}

function allowedOrigins(request: Request): Set<string> {
  const allowed = new Set<string>();
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (site) {
    try {
      allowed.add(new URL(site).origin);
    } catch {
      // ignore a malformed setting
    }
  }
  const host = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || request.headers.get('host');
  if (host) {
    const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const proto = forwardedProto || new URL(request.url).protocol.replace(':', '');
    allowed.add(`${proto}://${host}`);
  }
  return allowed;
}

export function forbiddenOrigin(): Response {
  return Response.json(
    { ok: false, error: { code: 'forbidden_origin', message: 'Please use the Risaina website to do that.' } },
    { status: 403 },
  );
}
