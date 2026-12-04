/** Session cookies. All httpOnly: the browser's JavaScript never sees a token. */
export const ACCESS_COOKIE = 'rs_at';
export const REFRESH_COOKIE = 'rs_rt';
/** A random id for this browser, sent with refresh and logout so the server can honour a retried refresh. */
export const DEVICE_COOKIE = 'rs_did';
/** Set for a few seconds by /api/session/refresh to stop a refresh → page → refresh loop. */
export const REFRESH_GUARD_COOKIE = 'rs_rf';

/** Refresh before rendering when the access token expires within this window. */
export const REFRESH_LEEWAY_MS = 60_000;

/** The request header proxy.ts uses to tell server components which path is being rendered. */
export const PATH_HEADER = 'x-rs-path';

const DEVICE_COOKIE_MAX_AGE = 60 * 60 * 24 * 400; // about 13 months, the browser maximum

export interface CookieOptions {
  httpOnly: true;
  secure: boolean;
  sameSite: 'lax';
  path: '/';
  expires?: Date;
  maxAge?: number;
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function baseCookieOptions(): CookieOptions {
  return { httpOnly: true, secure: isProduction(), sameSite: 'lax', path: '/' };
}

export function deviceCookieOptions(): CookieOptions {
  return { ...baseCookieOptions(), maxAge: DEVICE_COOKIE_MAX_AGE };
}

/** A new device id: 32 hex characters. */
export function newDeviceId(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

export function isDeviceId(value: string | undefined): value is string {
  return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
}
