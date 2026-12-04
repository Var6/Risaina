import type { Tokens } from '../types';
import { ACCESS_COOKIE, baseCookieOptions, type CookieOptions, REFRESH_COOKIE } from './constants';

/** Anything that can write cookies: next/headers cookies() in actions and route handlers, or NextResponse.cookies. */
export interface CookieWriter {
  set(name: string, value: string, options: CookieOptions): unknown;
}

function expiry(iso: string, fallbackMs: number): Date {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? new Date(Date.now() + fallbackMs) : new Date(ms);
}

export function writeTokens(writer: CookieWriter, tokens: Tokens): void {
  const base = baseCookieOptions();
  writer.set(ACCESS_COOKIE, tokens.accessToken, { ...base, expires: expiry(tokens.accessExpiresAt, 15 * 60_000) });
  writer.set(REFRESH_COOKIE, tokens.refreshToken, {
    ...base,
    expires: expiry(tokens.refreshExpiresAt, 30 * 24 * 60 * 60_000),
  });
}

export function clearTokens(writer: CookieWriter): void {
  const base = baseCookieOptions();
  writer.set(ACCESS_COOKIE, '', { ...base, maxAge: 0 });
  writer.set(REFRESH_COOKIE, '', { ...base, maxAge: 0 });
}
