import type { ApiErrorBody, Tokens } from '../types';
import { type BackendFetch, backendFetch, NETWORK_ERROR_CODE, type RequestContext } from './backend';

/**
 * Refresh-token rotation, made safe for parallel requests.
 *
 * The API's refresh tokens are SINGLE USE: presenting one that was already rotated revokes the whole
 * session family (the person is signed out everywhere on the web). A page render, its server actions and
 * proxy.ts can all notice an expired access token at the same moment, so within this server process:
 *
 * - concurrent refreshes of the same refresh token share ONE request (an in-flight promise keyed by it);
 * - a successful result is remembered for RECENT_TTL_MS, so a request that still carries the old cookie
 *   (sent before the browser stored the new one) gets the same new pair instead of re-presenting a spent token.
 *
 * The registry lives on globalThis so proxy.ts and the app's server bundles share it when they run in the
 * same Node process. Across separate serverless instances the API's own grace (a retry within 60 s from the
 * same deviceId while the replacement is unused) is the remaining safety net.
 */

export type RefreshOutcome =
  /** New tokens: store them. */
  | { kind: 'ok'; tokens: Tokens }
  /** The refresh token is dead (expired, revoked, reused): sign out locally. */
  | { kind: 'invalid'; error: ApiErrorBody }
  /** The API couldn't answer (asleep, down, rate limited): keep the cookies and try again later. */
  | { kind: 'unavailable'; error: ApiErrorBody };

export const RECENT_TTL_MS = 20_000;

interface Registry {
  inflight: Map<string, Promise<RefreshOutcome>>;
  recent: Map<string, { tokens: Tokens; at: number }>;
}

const REGISTRY_KEY = Symbol.for('risaina.web.refresh-registry');

function registry(): Registry {
  const g = globalThis as typeof globalThis & { [REGISTRY_KEY]?: Registry };
  let r = g[REGISTRY_KEY];
  if (!r) {
    r = { inflight: new Map(), recent: new Map() };
    g[REGISTRY_KEY] = r;
  }
  return r;
}

/** Test helper. */
export function resetRefreshRegistry(): void {
  const r = registry();
  r.inflight.clear();
  r.recent.clear();
}

export interface RefreshOptions extends RequestContext {
  deviceId?: string | null;
  fetcher?: BackendFetch;
  now?: () => number;
}

export function refreshSession(refreshToken: string, options: RefreshOptions = {}): Promise<RefreshOutcome> {
  const now = options.now ?? Date.now;
  const r = registry();

  const t = now();
  for (const [key, entry] of r.recent) {
    if (t - entry.at > RECENT_TTL_MS) r.recent.delete(key);
  }
  const recent = r.recent.get(refreshToken);
  if (recent) return Promise.resolve({ kind: 'ok', tokens: recent.tokens });

  const pending = r.inflight.get(refreshToken);
  if (pending) return pending;

  const promise = performRefresh(refreshToken, options).then((outcome) => {
    if (outcome.kind === 'ok') r.recent.set(refreshToken, { tokens: outcome.tokens, at: now() });
    return outcome;
  });
  r.inflight.set(refreshToken, promise);
  // Clean up whether it resolved or (unexpectedly) rejected; callers still see the original result.
  promise.then(
    () => r.inflight.delete(refreshToken),
    () => r.inflight.delete(refreshToken),
  );
  return promise;
}

async function performRefresh(refreshToken: string, options: RefreshOptions): Promise<RefreshOutcome> {
  const fetcher = options.fetcher ?? backendFetch;
  const body: { refreshToken: string; deviceId?: string } = { refreshToken };
  if (options.deviceId) body.deviceId = options.deviceId;
  const res = await fetcher<{ tokens: Tokens }>('/auth/refresh', {
    method: 'POST',
    body,
    clientIp: options.clientIp,
    userAgent: options.userAgent,
  });
  if (res.ok && res.data?.tokens?.accessToken && res.data.tokens.refreshToken) {
    return { kind: 'ok', tokens: res.data.tokens };
  }
  if (res.ok) {
    return { kind: 'unavailable', error: { code: 'bad_response', message: 'Unexpected refresh response' } };
  }
  // 401: invalid, revoked, reused or expired. 400: a malformed token can never work either.
  if (res.status === 401 || res.status === 400) return { kind: 'invalid', error: res.error };
  return {
    kind: 'unavailable',
    error: res.status === 0 ? { ...res.error, code: NETWORK_ERROR_CODE } : res.error,
  };
}
