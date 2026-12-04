import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendFetch, BackendRequest } from '@/lib/session/backend';
import { authedRequest, type SessionStore } from '@/lib/session/core';
import { accessTokenExpiresAt, needsRefresh } from '@/lib/session/jwt';
import { RECENT_TTL_MS, refreshSession, resetRefreshRegistry } from '@/lib/session/refresh';
import type { ApiResult, Tokens } from '@/lib/types';

const NOW = Date.UTC(2026, 11, 5, 10, 0, 0);

function jwt(expMs: number): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', exp: Math.floor(expMs / 1000) })}.sig`;
}

function tokens(n: number, accessExp = NOW + 15 * 60_000): Tokens {
  return {
    accessToken: jwt(accessExp) + n,
    accessExpiresAt: new Date(accessExp).toISOString(),
    refreshToken: `refresh-token-number-${n}-xxxxxxxxxx`,
    refreshExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString(),
  };
}

function memoryStore(initial: { accessToken?: string; refreshToken?: string; deviceId?: string }) {
  const state = { ...initial, saved: [] as Tokens[], cleared: 0 };
  const store: SessionStore = {
    read: () => ({ accessToken: state.accessToken, refreshToken: state.refreshToken, deviceId: state.deviceId }),
    save: (t) => {
      state.saved.push(t);
      state.accessToken = t.accessToken;
      state.refreshToken = t.refreshToken;
    },
    clear: () => {
      state.cleared += 1;
      state.accessToken = undefined;
      state.refreshToken = undefined;
    },
  };
  return { store, state };
}

/** A fake API: valid access tokens, single-use refresh tokens, and a log of every call. */
function fakeApi(options: { validAccess: Set<string>; refreshes: Map<string, Tokens>; delayMs?: number }) {
  const calls: Array<{ path: string; req: BackendRequest }> = [];
  const spent = new Set<string>();
  const fetcher: BackendFetch = async <T>(path: string, req: BackendRequest = {}): Promise<ApiResult<T>> => {
    calls.push({ path, req });
    if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs));
    if (path === '/auth/refresh') {
      const token = (req.body as { refreshToken: string }).refreshToken;
      const next = options.refreshes.get(token);
      if (!next || spent.has(token)) {
        return { ok: false, status: 401, error: { code: 'unauthorized', message: 'Refresh token reuse detected' } };
      }
      spent.add(token);
      options.validAccess.add(next.accessToken);
      return { ok: true, status: 200, data: { tokens: next } as T };
    }
    if (!req.accessToken || !options.validAccess.has(req.accessToken)) {
      return { ok: false, status: 401, error: { code: 'unauthorized', message: 'Unauthorized' } };
    }
    return { ok: true, status: 200, data: { path } as T };
  };
  return { fetcher, calls, spent };
}

beforeEach(() => resetRefreshRegistry());
afterEach(() => vi.useRealTimers());

describe('access token expiry', () => {
  it('reads exp from the JWT payload', () => {
    expect(accessTokenExpiresAt(jwt(NOW + 60_000))).toBe(Math.floor((NOW + 60_000) / 1000) * 1000);
    expect(accessTokenExpiresAt('not-a-jwt')).toBeNull();
    expect(accessTokenExpiresAt(undefined)).toBeNull();
  });

  it('refreshes when missing or within the leeway, not when an unreadable token is present', () => {
    expect(needsRefresh(undefined, NOW, 60_000)).toBe(true);
    expect(needsRefresh(jwt(NOW + 30_000), NOW, 60_000)).toBe(true);
    expect(needsRefresh(jwt(NOW - 1), NOW, 60_000)).toBe(true);
    expect(needsRefresh(jwt(NOW + 10 * 60_000), NOW, 60_000)).toBe(false);
    expect(needsRefresh('opaque', NOW, 60_000)).toBe(false);
  });
});

describe('refreshSession', () => {
  it('shares one in-flight request between concurrent callers of the same refresh token', async () => {
    const t1 = tokens(1);
    const api = fakeApi({ validAccess: new Set(), refreshes: new Map([['rt-0-aaaaaaaaaaaaaaaaaaaa', t1]]), delayMs: 20 });
    const results = await Promise.all(
      Array.from({ length: 5 }, () => refreshSession('rt-0-aaaaaaaaaaaaaaaaaaaa', { fetcher: api.fetcher, deviceId: 'd1' })),
    );
    expect(api.calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1);
    for (const r of results) expect(r).toEqual({ kind: 'ok', tokens: t1 });
    expect(api.calls[0].req.body).toEqual({ refreshToken: 'rt-0-aaaaaaaaaaaaaaaaaaaa', deviceId: 'd1' });
  });

  it('answers a late caller holding the old token from the recent result instead of re-spending it', async () => {
    let clock = NOW;
    const t1 = tokens(1);
    const api = fakeApi({ validAccess: new Set(), refreshes: new Map([['rt-0-bbbbbbbbbbbbbbbbbbbb', t1]]) });
    const first = await refreshSession('rt-0-bbbbbbbbbbbbbbbbbbbb', { fetcher: api.fetcher, now: () => clock });
    clock += RECENT_TTL_MS - 1;
    const late = await refreshSession('rt-0-bbbbbbbbbbbbbbbbbbbb', { fetcher: api.fetcher, now: () => clock });
    expect(first).toEqual(late);
    expect(api.calls).toHaveLength(1);

    clock += 2;
    const expired = await refreshSession('rt-0-bbbbbbbbbbbbbbbbbbbb', { fetcher: api.fetcher, now: () => clock });
    expect(expired.kind).toBe('invalid');
    expect(api.calls).toHaveLength(2);
  });

  it('classifies 401 as invalid and network or 5xx failures as unavailable, and does not cache failures', async () => {
    const down: BackendFetch = async <T>() =>
      ({ ok: false, status: 0, error: { code: 'network_unavailable', message: 'x' } }) as ApiResult<T>;
    expect((await refreshSession('rt-down-cccccccccccccccccc', { fetcher: down })).kind).toBe('unavailable');
    const err500: BackendFetch = async <T>() =>
      ({ ok: false, status: 500, error: { code: 'internal', message: 'x' } }) as ApiResult<T>;
    expect((await refreshSession('rt-down-cccccccccccccccccc', { fetcher: err500 })).kind).toBe('unavailable');
    const err401: BackendFetch = async <T>() =>
      ({ ok: false, status: 401, error: { code: 'unauthorized', message: 'x' } }) as ApiResult<T>;
    expect((await refreshSession('rt-down-cccccccccccccccccc', { fetcher: err401 })).kind).toBe('invalid');
  });
});

describe('authedRequest', () => {
  it('uses a valid access token without refreshing', async () => {
    const t0 = tokens(0);
    const api = fakeApi({ validAccess: new Set([t0.accessToken]), refreshes: new Map() });
    const { store, state } = memoryStore({ accessToken: t0.accessToken, refreshToken: t0.refreshToken });
    const res = await authedRequest('/celebrations', {}, { store, canRefresh: true, fetcher: api.fetcher, now: () => NOW });
    expect(res.ok).toBe(true);
    expect(api.calls.map((c) => c.path)).toEqual(['/celebrations']);
    expect(state.saved).toHaveLength(0);
  });

  it('on a 401, refreshes once, retries once, and stores the new tokens', async () => {
    const t0 = tokens(0);
    const t1 = tokens(1);
    const api = fakeApi({ validAccess: new Set(), refreshes: new Map([[t0.refreshToken, t1]]) });
    const { store, state } = memoryStore({ accessToken: t0.accessToken, refreshToken: t0.refreshToken, deviceId: 'dev' });
    const res = await authedRequest('/celebrations', {}, { store, canRefresh: true, fetcher: api.fetcher, now: () => NOW });
    expect(res.ok).toBe(true);
    expect(api.calls.map((c) => c.path)).toEqual(['/celebrations', '/auth/refresh', '/celebrations']);
    expect(api.calls[2].req.accessToken).toBe(t1.accessToken);
    expect(state.saved).toEqual([t1]);
  });

  it('never retries more than once, even if the retry is also rejected', async () => {
    const t0 = tokens(0);
    const t1 = tokens(1);
    const api = fakeApi({ validAccess: new Set(), refreshes: new Map([[t0.refreshToken, t1]]) });
    // The new access token is "revoked" right away: the retry gets 401 too.
    const fetcher: BackendFetch = async <T>(path: string, req?: BackendRequest) => {
      const res = await api.fetcher<T>(path, req);
      if (path !== '/auth/refresh') return { ok: false, status: 401, error: { code: 'unauthorized', message: 'x' } };
      return res;
    };
    const { store } = memoryStore({ accessToken: t0.accessToken, refreshToken: t0.refreshToken });
    const res = await authedRequest('/celebrations', {}, { store, canRefresh: true, fetcher, now: () => NOW });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
    expect(api.calls.map((c) => c.path)).toEqual(['/celebrations', '/auth/refresh', '/celebrations']);
  });

  it('refreshes before calling when the access token expires within 60 s', async () => {
    const t0 = tokens(0, NOW + 30_000);
    const t1 = tokens(1);
    const api = fakeApi({ validAccess: new Set([t0.accessToken]), refreshes: new Map([[t0.refreshToken, t1]]) });
    const { store } = memoryStore({ accessToken: t0.accessToken, refreshToken: t0.refreshToken });
    const res = await authedRequest('/me', {}, { store, canRefresh: true, fetcher: api.fetcher, now: () => NOW });
    expect(res.ok).toBe(true);
    expect(api.calls.map((c) => c.path)).toEqual(['/auth/refresh', '/me']);
    expect(api.calls[1].req.accessToken).toBe(t1.accessToken);
  });

  it('parallel calls with the same expired session spend the refresh token exactly once', async () => {
    const t0 = tokens(0, NOW - 1000);
    const t1 = tokens(1);
    const api = fakeApi({ validAccess: new Set(), refreshes: new Map([[t0.refreshToken, t1]]), delayMs: 10 });
    const results = await Promise.all(
      ['/me', '/celebrations', '/celebrations/abc'].map((path) => {
        const { store } = memoryStore({ accessToken: t0.accessToken, refreshToken: t0.refreshToken });
        return authedRequest(path, {}, { store, canRefresh: true, fetcher: api.fetcher, now: () => NOW });
      }),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(api.calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1);
    expect(api.spent.size).toBe(1);
  });

  it('while rendering (canRefresh false) it never rotates the token and reports the 401', async () => {
    const t0 = tokens(0, NOW - 1000);
    const api = fakeApi({ validAccess: new Set(), refreshes: new Map([[t0.refreshToken, tokens(1)]]) });
    const { store, state } = memoryStore({ accessToken: t0.accessToken, refreshToken: t0.refreshToken });
    const res = await authedRequest('/me', {}, { store, canRefresh: false, fetcher: api.fetcher, now: () => NOW });
    expect(res.status).toBe(401);
    expect(api.calls.map((c) => c.path)).toEqual(['/me']);
    expect(state.saved).toHaveLength(0);
  });

  it('clears the session when the refresh token is rejected', async () => {
    const t0 = tokens(0, NOW - 1000);
    const api = fakeApi({ validAccess: new Set(), refreshes: new Map() });
    const { store, state } = memoryStore({ accessToken: t0.accessToken, refreshToken: t0.refreshToken });
    const res = await authedRequest('/me', {}, { store, canRefresh: true, fetcher: api.fetcher, now: () => NOW });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
    expect(state.cleared).toBe(1);
    // The rejected refresh is the only call: no API call is made without an access token.
    expect(api.calls.map((c) => c.path)).toEqual(['/auth/refresh']);
  });

  it('keeps the session when the API is unreachable during refresh', async () => {
    const t0 = tokens(0, NOW - 1000);
    const fetcher: BackendFetch = async <T>() =>
      ({ ok: false, status: 0, error: { code: 'network_unavailable', message: 'x' } }) as ApiResult<T>;
    const { store, state } = memoryStore({ accessToken: t0.accessToken, refreshToken: t0.refreshToken });
    const res = await authedRequest('/me', {}, { store, canRefresh: true, fetcher, now: () => NOW });
    expect(res.ok).toBe(false);
    expect(state.cleared).toBe(0);
    expect(state.refreshToken).toBe(t0.refreshToken);
  });

  it('returns no_session without calling the API when signed out', async () => {
    const api = fakeApi({ validAccess: new Set(), refreshes: new Map() });
    const { store } = memoryStore({});
    const res = await authedRequest('/me', {}, { store, canRefresh: true, fetcher: api.fetcher, now: () => NOW });
    expect(res).toMatchObject({ ok: false, status: 401, error: { code: 'no_session' } });
    expect(api.calls).toHaveLength(0);
  });
});
