import type { ApiResult, Tokens } from '../types';
import { type BackendFetch, type BackendRequest, backendFetch, type RequestContext } from './backend';
import { REFRESH_LEEWAY_MS } from './constants';
import { needsRefresh } from './jwt';
import { type RefreshOutcome, refreshSession } from './refresh';

/** Where the current request's tokens live (cookies in production, a plain object in tests). */
export interface SessionStore {
  read(): { accessToken?: string; refreshToken?: string; deviceId?: string };
  /** Store rotated tokens. Only possible where cookies can be written (route handlers, server actions). */
  save(tokens: Tokens): void;
  /** Forget the session after the API said the refresh token is dead. */
  clear(): void;
}

export interface AuthedRequestDeps {
  store: SessionStore;
  /** False while rendering a server component: cookies can't be written, so never rotate tokens there. */
  canRefresh: boolean;
  context?: RequestContext;
  fetcher?: BackendFetch;
  refresh?: (refreshToken: string, options: Parameters<typeof refreshSession>[1]) => Promise<RefreshOutcome>;
  now?: () => number;
}

export const NO_SESSION_CODE = 'no_session';

/**
 * Calls the API as the signed-in person.
 * - When the access token is missing or about to expire, refreshes first (if allowed).
 * - On a 401, refreshes ONCE and retries ONCE (if allowed and not already refreshed for this call).
 * - Concurrent refreshes are shared by refreshSession, so parallel calls never spend a token twice.
 */
export async function authedRequest<T>(
  path: string,
  init: Omit<BackendRequest, 'accessToken'>,
  deps: AuthedRequestDeps,
): Promise<ApiResult<T>> {
  const fetcher = deps.fetcher ?? backendFetch;
  const refresh = deps.refresh ?? refreshSession;
  const now = deps.now ?? Date.now;
  const session = deps.store.read();
  let accessToken = session.accessToken;
  let refreshToken = session.refreshToken;
  let refreshed = false;

  async function tryRefresh(): Promise<boolean> {
    if (!deps.canRefresh || refreshed || !refreshToken) return false;
    refreshed = true;
    const outcome = await refresh(refreshToken, {
      deviceId: session.deviceId,
      clientIp: deps.context?.clientIp,
      userAgent: deps.context?.userAgent,
      fetcher: deps.fetcher,
    });
    if (outcome.kind === 'ok') {
      deps.store.save(outcome.tokens);
      accessToken = outcome.tokens.accessToken;
      refreshToken = outcome.tokens.refreshToken;
      return true;
    }
    if (outcome.kind === 'invalid') {
      deps.store.clear();
      accessToken = undefined;
      refreshToken = undefined;
    }
    return false;
  }

  if (refreshToken && needsRefresh(accessToken, now(), REFRESH_LEEWAY_MS)) {
    await tryRefresh();
  }

  if (!accessToken) {
    return { ok: false, status: 401, error: { code: NO_SESSION_CODE, message: 'Not signed in' } };
  }

  const call = () => fetcher<T>(path, { ...init, ...deps.context, accessToken });
  let res = await call();
  if (!res.ok && res.status === 401 && (await tryRefresh())) {
    res = await call();
  }
  return res;
}
