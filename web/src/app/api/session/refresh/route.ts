import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { contextFrom } from '@/lib/session/backend';
import {
  baseCookieOptions,
  DEVICE_COOKIE,
  REFRESH_COOKIE,
  REFRESH_GUARD_COOKIE,
} from '@/lib/session/constants';
import { clearTokens, writeTokens } from '@/lib/session/cookies';
import { refreshSession } from '@/lib/session/refresh';
import { safeNextPath } from '@/lib/site';

/**
 * Where a server component sends the browser when the API rejected its access token: refresh here (route
 * handlers can store cookies) and go straight back. A short guard cookie stops a loop if the API keeps
 * saying no; then the person signs in again.
 */
export async function GET(request: NextRequest) {
  const next = safeNextPath(request.nextUrl.searchParams.get('next'));
  const jar = await cookies();
  const refreshToken = jar.get(REFRESH_COOKIE)?.value;
  const guarded = jar.get(REFRESH_GUARD_COOKIE)?.value === '1';

  const toSignIn = () => {
    const url = new URL('/signin', request.url);
    url.searchParams.set('next', next);
    url.searchParams.set('expired', '1');
    const response = NextResponse.redirect(url, 303);
    clearTokens(response.cookies);
    return response;
  };

  if (!refreshToken || guarded) return toSignIn();

  const outcome = await refreshSession(refreshToken, {
    deviceId: jar.get(DEVICE_COOKIE)?.value,
    ...contextFrom(request.headers),
  });
  if (outcome.kind === 'invalid') return toSignIn();

  const response = NextResponse.redirect(new URL(next, request.url), 303);
  if (outcome.kind === 'ok') writeTokens(response.cookies, outcome.tokens);
  response.cookies.set(REFRESH_GUARD_COOKIE, '1', { ...baseCookieOptions(), maxAge: 15 });
  return response;
}
