/** Form checks shared by the browser forms and the route handlers. They mirror the API's rules. */

/** backend/src/modules/auth/schemas.ts: Password = min 10, max 200. */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;
export const NAME_MAX = 60;
export const EMAIL_MAX = 254;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Checked<T> = { ok: true; value: T } | { ok: false; field: string; message: string };

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function hasControlCharacters(value: string): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function checkEmail(raw: unknown): string | null {
  const email = str(raw).trim();
  if (!email) return 'Please enter your email address.';
  if (email.length > EMAIL_MAX || !EMAIL_RE.test(email)) return 'Please enter a valid email address.';
  return null;
}

export function checkNewPassword(raw: unknown): string | null {
  const password = str(raw);
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters for your password.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters for your password.`;
  return null;
}

export function checkDisplayName(raw: unknown): string | null {
  const name = str(raw).trim();
  if (!name) return 'Please enter your name.';
  if (name.length > NAME_MAX) return `Use at most ${NAME_MAX} characters for your name.`;
  if (hasControlCharacters(name)) return 'Your name contains characters we can’t use.';
  return null;
}

export function validateSignIn(body: Record<string, unknown>): Checked<{ email: string; password: string }> {
  const emailProblem = checkEmail(body.email);
  if (emailProblem) return { ok: false, field: 'email', message: emailProblem };
  const password = str(body.password);
  if (!password) return { ok: false, field: 'password', message: 'Please enter your password.' };
  if (password.length > PASSWORD_MAX) return { ok: false, field: 'password', message: 'That password is too long.' };
  return { ok: true, value: { email: str(body.email).trim().toLowerCase(), password } };
}

export function validateSignUp(
  body: Record<string, unknown>,
): Checked<{ displayName: string; email: string; password: string }> {
  const nameProblem = checkDisplayName(body.displayName);
  if (nameProblem) return { ok: false, field: 'displayName', message: nameProblem };
  const emailProblem = checkEmail(body.email);
  if (emailProblem) return { ok: false, field: 'email', message: emailProblem };
  const passwordProblem = checkNewPassword(body.password);
  if (passwordProblem) return { ok: false, field: 'password', message: passwordProblem };
  return {
    ok: true,
    value: {
      displayName: str(body.displayName).trim(),
      email: str(body.email).trim().toLowerCase(),
      password: str(body.password),
    },
  };
}

/** The contract requires https:// map links of at most 2000 characters. */
export function checkMapUrl(raw: string): string | null {
  const url = raw.trim();
  if (!url) return null;
  if (url.length > 2000) return 'That map link is too long.';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return 'The map link must start with https://';
  } catch {
    return 'Paste a full map link starting with https://';
  }
  return null;
}
