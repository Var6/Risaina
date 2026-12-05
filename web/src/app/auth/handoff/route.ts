import { type NextRequest, NextResponse } from 'next/server';
import { HANDOFF_FALLBACK, isHandoffCode, safeHandoffNext } from '@/lib/handoff';
import { backendFetch, contextFrom } from '@/lib/session/backend';
import { DEVICE_COOKIE, deviceCookieOptions, isDeviceId, newDeviceId } from '@/lib/session/constants';
import { writeTokens } from '@/lib/session/cookies';
import type { AuthResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * GET /auth/handoff?code=…&next=/dashboard/… — the Risaina app opens this in the browser with a one-minute,
 * single-use code from POST /auth/web-handoff. The code is exchanged HERE, server to server, for a new web
 * session (the app's own session is untouched), the session cookies are set, and the browser goes to `next`,
 * which must be a same-site path under /dashboard.
 *
 * This is a top-level navigation from another app, so there is no Origin header to check; the code itself
 * (256 random bits, 60 seconds, single use) is the proof. Codes never reach the logs: Next.js doesn't log
 * query strings and the API strips them.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get('code');
  const next = safeHandoffNext(params.get('next'));

  const toSignIn = (reason: 'expired' | 'unavailable') => {
    const url = new URL('/signin', request.url);
    url.searchParams.set('next', next);
    url.searchParams.set('handoff', reason);
    return finish(NextResponse.redirect(url, 303));
  };

  if (!isHandoffCode(code)) return toSignIn('expired');

  const existingDevice = request.cookies.get(DEVICE_COOKIE)?.value;
  const deviceId = isDeviceId(existingDevice) ? existingDevice : newDeviceId();
  const context = contextFrom(request.headers);

  const res = await backendFetch<AuthResponse>('/auth/web-handoff/exchange', {
    method: 'POST',
    body: { code, deviceId },
    timeoutMs: 60_000,
    ...context,
  });
  if (!res.ok) return toSignIn(res.status === 400 || res.status === 404 ? 'expired' : 'unavailable');
  if (!res.data?.tokens?.accessToken) return toSignIn('unavailable');

  // A session this browser already had is simply replaced, not signed out on the server: the API's logout
  // also ends that person's live location sharing, which a website visit must never do.
  const response = finish(NextResponse.redirect(new URL(next || HANDOFF_FALLBACK, request.url), 303));
  writeTokens(response.cookies, res.data.tokens);
  if (deviceId !== existingDevice) response.cookies.set(DEVICE_COOKIE, deviceId, deviceCookieOptions());
  return response;
}

/** The code is in this URL: never cache the response and never send it on as a referrer. */
function finish(response: NextResponse): NextResponse {
  response.headers.set('cache-control', 'no-store');
  response.headers.set('referrer-policy', 'no-referrer');
  return response;
}
