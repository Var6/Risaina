import { jsonError, readJson, signInThrough } from '@/lib/server/auth-handler';
import { forbiddenOrigin, isSameOrigin } from '@/lib/server/origin';

/** Receives the ID token (credential) from Google Identity Services and signs in with /auth/google. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return forbiddenOrigin();
  const body = await readJson(request);
  const credential = typeof body?.credential === 'string' ? body.credential : '';
  if (!credential || credential.length > 4096) {
    return jsonError(400, 'validation_failed', 'Google sign-in didn’t complete. Please try again.');
  }
  return signInThrough(request, '/auth/google', { idToken: credential }, 'google', body?.next);
}
