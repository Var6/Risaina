import { type NextRequest, NextResponse } from 'next/server';
import { contextFrom } from './lib/session/backend';
import {
  ACCESS_COOKIE,
  DEVICE_COOKIE,
  deviceCookieOptions,
  isDeviceId,
  newDeviceId,
  PATH_HEADER,
  REFRESH_COOKIE,
  REFRESH_LEEWAY_MS,
} from './lib/session/constants';
import { clearTokens, writeTokens } from './lib/session/cookies';
import { needsRefresh } from './lib/session/jwt';
import { refreshSession } from './lib/session/refresh';
import { safeNextPath } from './lib/site';
import type { Tokens } from './lib/types';

/**
 * Runs before the signed-in pages (and their server actions) render:
 * 1. If the access token is missing or expires within 60 s, refresh it HERE, once, before any server
 *    component starts calling the API in parallel. The new cookies go to the browser on the response and to
 *    the render on the forwarded request.
 * 2. /dashboard without a session → /signin?next=…; /signin or /signup with one → the dashboard.
 * 3. Gives every browser a device id (rs_did) for refresh and logout.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const accessToken = request.cookies.get(ACCESS_COOKIE)?.value || undefined;
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value || undefined;
  const existingDevice = request.cookies.get(DEVICE_COOKIE)?.value;
  const deviceId = isDeviceId(existingDevice) ? existingDevice : newDeviceId();
  const newDevice = deviceId !== existingDevice;

  let tokens: Tokens | null = null;
  let cleared = false;
  if (refreshToken && needsRefresh(accessToken, Date.now(), REFRESH_LEEWAY_MS)) {
    const outcome = await refreshSession(refreshToken, { deviceId, ...contextFrom(request.headers) });
    if (outcome.kind === 'ok') tokens = outcome.tokens;
    else if (outcome.kind === 'invalid') cleared = true;
    // 'unavailable': keep the cookies; the page shows the API's state and a later request retries.
  }

  const signedIn = tokens !== null || (!cleared && Boolean(accessToken || refreshToken));
  const isDashboard = pathname === '/dashboard' || pathname.startsWith('/dashboard/');
  const isAuthPage = pathname === '/signin' || pathname === '/signup';

  const finish = (response: NextResponse) => {
    if (tokens) writeTokens(response.cookies, tokens);
    else if (cleared) clearTokens(response.cookies);
    if (newDevice) response.cookies.set(DEVICE_COOKIE, deviceId, deviceCookieOptions());
    return response;
  };

  if (isDashboard && !signedIn) {
    const url = new URL('/signin', request.url);
    url.searchParams.set('next', pathname + search);
    return finish(NextResponse.redirect(url));
  }
  if (isAuthPage && signedIn && request.method === 'GET') {
    const next = safeNextPath(request.nextUrl.searchParams.get('next'));
    return finish(NextResponse.redirect(new URL(next, request.url)));
  }

  // Forward the up-to-date cookies to the render so it never uses the spent token.
  if (tokens) {
    request.cookies.set(ACCESS_COOKIE, tokens.accessToken);
    request.cookies.set(REFRESH_COOKIE, tokens.refreshToken);
  } else if (cleared) {
    request.cookies.delete(ACCESS_COOKIE);
    request.cookies.delete(REFRESH_COOKIE);
  }
  if (newDevice) request.cookies.set(DEVICE_COOKIE, deviceId);

  const forwarded = new Headers(request.headers);
  forwarded.set('cookie', request.cookies.toString());
  forwarded.set(PATH_HEADER, pathname + search);
  return finish(NextResponse.next({ request: { headers: forwarded } }));
}

export const config = {
  // /join/{code} too: it shows a signed-in Accept button, so its session is refreshed the same way.
  matcher: ['/dashboard', '/dashboard/:path*', '/signin', '/signup', '/join/:path*'],
};
