import { proxyHeaders } from '../server/proxy-headers';
import type { ApiResult } from '../types';

/**
 * One request from the website's server to the Risaina API. Never called from the browser: the backend's
 * CORS stays closed and tokens stay on the server.
 */

export const DEFAULT_API_URL = 'http://localhost:8080';
/** Render's free tier sleeps; the first request after a nap can take most of a minute. */
export const DEFAULT_TIMEOUT_MS = 70_000;

export function apiBaseUrl(): string {
  const raw = process.env.RISAINA_API_URL?.trim() || DEFAULT_API_URL;
  return `${raw.replace(/\/+$/, '')}/api/v1`;
}

export interface RequestContext {
  /** The visitor's IP, forwarded so the API's per-IP rate limits apply per person, not per Vercel server. */
  clientIp?: string | null;
  /** The visitor's browser, recorded on the session it creates. */
  userAgent?: string | null;
}

export interface BackendRequest extends RequestContext {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  accessToken?: string | null;
  timeoutMs?: number;
  /** Next.js fetch cache options for public reads (ISR). Authenticated calls are never cached. */
  next?: { revalidate?: number | false; tags?: string[] };
  /**
   * Hand back the API's Response itself on success instead of reading JSON (a file to stream on, like the RSVP
   * CSV export). Errors are still read into `error`.
   */
  raw?: boolean;
  /** The Accept header (default application/json). */
  accept?: string;
  fetchImpl?: typeof fetch;
}

export type BackendFetch = <T>(path: string, req?: BackendRequest) => Promise<ApiResult<T>>;

export const NETWORK_ERROR_CODE = 'network_unavailable';

export const backendFetch: BackendFetch = async <T>(path: string, req: BackendRequest = {}): Promise<ApiResult<T>> => {
  const { method = 'GET', body, accessToken, timeoutMs = DEFAULT_TIMEOUT_MS, next, fetchImpl = fetch } = req;
  const headers: Record<string, string> = { accept: req.accept ?? 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  if (req.clientIp) headers['x-forwarded-for'] = req.clientIp;
  Object.assign(headers, proxyHeaders(req.clientIp));
  headers['user-agent'] = req.userAgent ? req.userAgent.slice(0, 400) : 'Risaina-Web';

  let res: Response;
  try {
    const init: RequestInit & { next?: BackendRequest['next'] } = {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    };
    if (next && !accessToken) init.next = next;
    else init.cache = 'no-store';
    res = await fetchImpl(`${apiBaseUrl()}${path}`, init);
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      status: 0,
      error: {
        code: NETWORK_ERROR_CODE,
        message: timedOut ? 'The Risaina server took too long to answer' : 'The Risaina server could not be reached',
      },
    };
  }

  if (res.status === 204) return { ok: true, status: 204, data: undefined as T };
  if (req.raw && res.ok) return { ok: true, status: res.status, data: res as T };

  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  if (res.ok) return { ok: true, status: res.status, data: json as T };

  const envelope = (json as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error;
  return {
    ok: false,
    status: res.status,
    error: {
      code: typeof envelope?.code === 'string' ? envelope.code : `http_${res.status}`,
      message: typeof envelope?.message === 'string' ? envelope.message : res.statusText || 'Request failed',
      details: envelope?.details,
    },
  };
};

/** The first address in X-Forwarded-For (Vercel sets it to the visitor), else X-Real-IP. */
export function clientIpFrom(headers: Headers): string | null {
  const xff = headers.get('x-forwarded-for');
  const first = xff?.split(',')[0]?.trim();
  if (first) return first;
  return headers.get('x-real-ip')?.trim() || null;
}

export function contextFrom(headers: Headers): RequestContext {
  return { clientIp: clientIpFrom(headers), userAgent: headers.get('user-agent') };
}
