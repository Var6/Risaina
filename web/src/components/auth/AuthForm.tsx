'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { checkDisplayName, checkEmail, checkNewPassword, PASSWORD_MAX, PASSWORD_MIN, NAME_MAX } from '@/lib/validation';
import { LegalLink } from '../LegalLink';
import { SLOW_TEXT, useSlowFlag } from '../useSlowFlag';
import { GoogleButton } from './GoogleButton';
import styles from './auth.module.css';

type Mode = 'signin' | 'signup';
type FieldErrors = Partial<Record<'displayName' | 'email' | 'password', string>>;

const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? '';

export function AuthForm({ mode, next, notice }: { mode: Mode; next: string; notice?: string | null }) {
  const id = useId();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const slow = useSlowFlag(pending);

  function validate(): FieldErrors {
    const errors: FieldErrors = {};
    if (mode === 'signup') {
      const n = checkDisplayName(displayName);
      if (n) errors.displayName = n;
    }
    const e = checkEmail(email);
    if (e) errors.email = e;
    if (mode === 'signup') {
      const p = checkNewPassword(password);
      if (p) errors.password = p;
    } else if (!password) {
      errors.password = 'Please enter your password.';
    }
    return errors;
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const errors = validate();
    setFieldErrors(errors);
    setError(null);
    const first = Object.keys(errors)[0];
    if (first) {
      document.getElementById(`${id}-${first}`)?.focus();
      return;
    }
    setPending(true);
    try {
      const res = await fetch(`/api/session/${mode}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(mode === 'signup' ? { displayName, email, password, next } : { email, password, next }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: true; next: string }
        | { ok: false; error: { code: string; message: string } }
        | null;
      if (data?.ok) {
        window.location.assign(data.next);
        return;
      }
      setError(data && !data.ok ? data.error.message : 'Something went wrong. Please try again.');
    } catch {
      setError('We couldn’t reach Risaina. Check your connection and try again.');
    }
    setPending(false);
  }

  const describe = (field: keyof FieldErrors, hint?: string) =>
    [fieldErrors[field] ? `${id}-${field}-error` : null, hint ? `${id}-${field}-hint` : null].filter(Boolean).join(' ') ||
    undefined;

  return (
    <div className="stack">
      {notice ? (
        <div className="alert alert-warning" role="status">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}

      <form className="form" noValidate onSubmit={onSubmit} aria-busy={pending}>
        {mode === 'signup' ? (
          <div className="field">
            <label className="label" htmlFor={`${id}-displayName`}>
              Your name
            </label>
            <input
              id={`${id}-displayName`}
              className="input"
              name="displayName"
              autoComplete="name"
              maxLength={NAME_MAX}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              aria-invalid={fieldErrors.displayName ? true : undefined}
              aria-describedby={describe('displayName')}
              required
            />
            {fieldErrors.displayName ? (
              <p className="field-error" id={`${id}-displayName-error`}>
                {fieldErrors.displayName}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="field">
          <label className="label" htmlFor={`${id}-email`}>
            Email
          </label>
          <input
            id={`${id}-email`}
            className="input"
            type="email"
            name="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={fieldErrors.email ? true : undefined}
            aria-describedby={describe('email')}
            required
          />
          {fieldErrors.email ? (
            <p className="field-error" id={`${id}-email-error`}>
              {fieldErrors.email}
            </p>
          ) : null}
        </div>

        <div className="field">
          <label className="label" htmlFor={`${id}-password`}>
            Password
          </label>
          <div className={styles.passwordRow}>
            <input
              id={`${id}-password`}
              className="input"
              type={showPassword ? 'text' : 'password'}
              name="password"
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              minLength={mode === 'signup' ? PASSWORD_MIN : undefined}
              maxLength={PASSWORD_MAX}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={fieldErrors.password ? true : undefined}
              aria-describedby={describe('password', mode === 'signup' ? 'hint' : undefined)}
              required
            />
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => setShowPassword((v) => !v)}
              aria-pressed={showPassword}
              aria-controls={`${id}-password`}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
          {mode === 'signup' ? (
            <p className="hint" id={`${id}-password-hint`}>
              At least {PASSWORD_MIN} characters.
            </p>
          ) : null}
          {fieldErrors.password ? (
            <p className="field-error" id={`${id}-password-error`}>
              {fieldErrors.password}
            </p>
          ) : null}
        </div>

        <button className="btn btn-primary btn-block" type="submit" disabled={pending}>
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          {mode === 'signup' ? (pending ? 'Creating your account…' : 'Create account') : pending ? 'Signing in…' : 'Sign in'}
        </button>
        {slow ? (
          <p className="hint center" role="status">
            {SLOW_TEXT}
          </p>
        ) : null}
      </form>

      {GOOGLE_CLIENT_ID ? (
        <>
          <div className={styles.divider}>
            <span>or</span>
          </div>
          <GoogleButton clientId={GOOGLE_CLIENT_ID} mode={mode} next={next} onError={setError} onPending={setPending} />
        </>
      ) : null}

      <p className="center small">
        {mode === 'signup' ? (
          <>
            Already have an account?{' '}
            <Link href={`/signin?next=${encodeURIComponent(next)}`}>Sign in</Link>
          </>
        ) : (
          <>
            New to Risaina? <Link href={`/signup?next=${encodeURIComponent(next)}`}>Create an account</Link>
          </>
        )}
      </p>
      {mode === 'signup' ? (
        <p className="center hint">
          By creating an account you agree to the <LegalLink href="/terms">terms</LegalLink> and the{' '}
          <LegalLink href="/privacy">privacy policy</LegalLink>. The same account works in the Risaina app.
        </p>
      ) : (
        <p className="center hint">Use the same email and password as in the Risaina app.</p>
      )}
    </div>
  );
}
