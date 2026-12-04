import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { forbiddenOrigin, isSameOrigin } from '@/lib/server/origin';
import { backendFetch, contextFrom } from '@/lib/session/backend';
import { DEVICE_COOKIE, REFRESH_COOKIE } from '@/lib/session/constants';
import { clearTokens } from '@/lib/session/cookies';

/** Signs out: revokes the session on the API (best effort) and always clears the cookies. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return forbiddenOrigin();
  const jar = await cookies();
  const refreshToken = jar.get(REFRESH_COOKIE)?.value;
  const deviceId = jar.get(DEVICE_COOKIE)?.value;
  if (refreshToken) {
    await backendFetch('/auth/logout', {
      method: 'POST',
      body: deviceId ? { refreshToken, deviceId } : { refreshToken },
      timeoutMs: 15_000,
      ...contextFrom(request.headers),
    });
  }
  const wantsJson = request.headers.get('accept')?.includes('application/json');
  const response = wantsJson
    ? NextResponse.json({ ok: true })
    : NextResponse.redirect(new URL('/?signedout=1', request.url), 303);
  clearTokens(response.cookies);
  return response;
}
