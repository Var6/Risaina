import { jsonError, readJson, signInThrough } from '@/lib/server/auth-handler';
import { forbiddenOrigin, isSameOrigin } from '@/lib/server/origin';
import { validateSignIn } from '@/lib/validation';

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return forbiddenOrigin();
  const body = await readJson(request);
  if (!body) return jsonError(400, 'validation_failed', 'Please fill in the form and try again.');
  const checked = validateSignIn(body);
  if (!checked.ok) return jsonError(400, 'validation_failed', checked.message);
  return signInThrough(request, '/auth/login', checked.value, 'signin', body.next);
}
