import 'server-only';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { type BackendRequest, contextFrom } from '../session/backend';
import { ACCESS_COOKIE, DEVICE_COOKIE, PATH_HEADER, REFRESH_COOKIE } from '../session/constants';
import { clearTokens, writeTokens } from '../session/cookies';
import { authedRequest, type SessionStore } from '../session/core';
import type { ApiResult } from '../types';

/**
 * The website's server-side API client. Server components, route handlers and server actions only:
 * the access token is read from the httpOnly cookie and never reaches the browser.
 *
 * - `apiFetch` is for SERVER COMPONENTS. Rendering can't write cookies, so it never rotates the refresh
 *   token (a rotated token that the browser never stores would sign the person out on the next request).
 *   proxy.ts refreshes before rendering; if the API still answers 401, the person is sent through
 *   /api/session/refresh, which can store the new cookies, and comes straight back.
 * - `actionFetch` is for SERVER ACTIONS and ROUTE HANDLERS. It refreshes when the token is about to
 *   expire, and on a 401 refreshes once and retries once, storing the new cookies.
 */

type Init = Omit<BackendRequest, 'accessToken' | 'clientIp' | 'userAgent'>;

async function cookieStore(): Promise<SessionStore> {
  const jar = await cookies();
  return {
    read: () => ({
      accessToken: jar.get(ACCESS_COOKIE)?.value || undefined,
      refreshToken: jar.get(REFRESH_COOKIE)?.value || undefined,
      deviceId: jar.get(DEVICE_COOKIE)?.value || undefined,
    }),
    save: (tokens) => writeTokens(jar, tokens),
    clear: () => clearTokens(jar),
  };
}

export async function apiFetch<T>(path: string, init: Init = {}): Promise<ApiResult<T>> {
  const [store, h] = await Promise.all([cookieStore(), headers()]);
  const res = await authedRequest<T>(path, init, { store, canRefresh: false, context: contextFrom(h) });
  if (!res.ok && res.status === 401) {
    const here = h.get(PATH_HEADER) || '/dashboard';
    redirect(`/api/session/refresh?next=${encodeURIComponent(here)}`);
  }
  return res;
}

export async function actionFetch<T>(path: string, init: Init = {}): Promise<ApiResult<T>> {
  const [store, h] = await Promise.all([cookieStore(), headers()]);
  return authedRequest<T>(path, init, { store, canRefresh: true, context: contextFrom(h) });
}
