import 'server-only';
import { NextResponse } from 'next/server';
import { type ErrorContext, friendlyError } from '../errors';
import { backendFetch, contextFrom } from '../session/backend';
import { DEVICE_COOKIE, deviceCookieOptions, isDeviceId, newDeviceId } from '../session/constants';
import { writeTokens } from '../session/cookies';
import { safeNextPath } from '../site';
import type { AuthResponse } from '../types';
import { forbiddenOrigin, isSameOrigin } from './origin';

export function jsonError(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ ok: false, error: { code, message } }, { status });
}

/** Reads a small JSON body; null when it isn't one. */
export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) return null;
  const text = await request.text();
  if (text.length > 16_384) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Signs in through the API (register, login or Google) and stores the session in httpOnly cookies.
 * Responds `{ok: true, next}` or `{ok: false, error: {code, message}}` with a friendly message.
 */
export async function signInThrough(
  request: Request,
  apiPath: '/auth/register' | '/auth/login' | '/auth/google',
  body: Record<string, string>,
  context: ErrorContext,
  next: unknown,
): Promise<NextResponse> {
  if (!isSameOrigin(request)) return forbiddenOrigin() as NextResponse;
  const res = await backendFetch<AuthResponse>(apiPath, { method: 'POST', body, ...contextFrom(request.headers) });
  if (!res.ok) {
    const status = res.status === 0 ? 503 : res.status;
    return jsonError(status, res.error.code, friendlyError(res.error, res.status, context));
  }
  if (!res.data?.tokens?.accessToken) {
    return jsonError(502, 'bad_response', friendlyError({ code: 'internal' }, 502, context));
  }
  const response = NextResponse.json({ ok: true, next: safeNextPath(typeof next === 'string' ? next : null) });
  writeTokens(response.cookies, res.data.tokens);
  const device = request.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${DEVICE_COOKIE}=([^;]+)`))?.[1];
  if (!isDeviceId(device)) response.cookies.set(DEVICE_COOKIE, newDeviceId(), deviceCookieOptions());
  return response;
}
