import { jsonError, readJson, signInThrough } from '@/lib/server/auth-handler';
import { forbiddenOrigin, isSameOrigin } from '@/lib/server/origin';
import { validateSignUp } from '@/lib/validation';

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return forbiddenOrigin();
  const body = await readJson(request);
  if (!body) return jsonError(400, 'validation_failed', 'Please fill in the form and try again.');
  const checked = validateSignUp(body);
  if (!checked.ok) return jsonError(400, 'validation_failed', checked.message);
  return signInThrough(request, '/auth/register', checked.value, 'signup', body.next);
}
