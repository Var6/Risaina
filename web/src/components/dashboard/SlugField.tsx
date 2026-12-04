'use client';

import { useEffect, useRef, useState } from 'react';
import { checkSlug } from '@/app/dashboard/actions';
import { normalizeSlugInput, SLUG_MAX, SLUG_PROBLEM_TEXT, slugProblem } from '@/lib/slug';

type Status =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'available' }
  | { kind: 'taken'; suggestion?: string }
  | { kind: 'invalid'; message: string }
  | { kind: 'error'; message: string };

/**
 * The web address field. Checks the format as you type and asks the API whether the address is free
 * (debounced). `current` is the celebration's own slug, which is always fine for it.
 */
export function SlugField({
  id,
  value,
  onChange,
  host,
  current,
  locked,
  externalError,
}: {
  id: string;
  value: string;
  onChange: (slug: string) => void;
  host: string;
  current?: string;
  locked?: boolean;
  externalError?: string | null;
}) {
  // The server's answer, remembered with the slug it was for; everything else is derived while rendering.
  const [checked, setChecked] = useState<{ slug: string; status: Status } | null>(null);
  const seq = useRef(0);

  const trimmed = value.replace(/-+$/, '');
  const problem = value ? slugProblem(trimmed) : null;
  const needsCheck = !locked && Boolean(value) && !problem && !(current && trimmed === current);

  useEffect(() => {
    if (!needsCheck) return;
    const mine = ++seq.current;
    const timer = setTimeout(async () => {
      let status: Status;
      try {
        const res = await checkSlug(trimmed);
        if (!res.ok) status = { kind: 'error', message: res.message };
        else if (res.data.available) status = { kind: 'available' };
        else status = { kind: 'taken', suggestion: res.data.suggestion };
      } catch {
        status = { kind: 'error', message: 'Couldn’t check right now. You can still save.' };
      }
      if (mine === seq.current) setChecked({ slug: trimmed, status });
    }, 450);
    return () => clearTimeout(timer);
  }, [needsCheck, trimmed]);

  const status: Status = !value
    ? { kind: 'idle' }
    : problem
      ? { kind: 'invalid', message: SLUG_PROBLEM_TEXT[problem] }
      : !needsCheck
        ? { kind: 'available' }
        : checked?.slug === trimmed
          ? checked.status
          : { kind: 'checking' };

  const message = externalError
    ? { tone: 'error', text: externalError }
    : locked
      ? { tone: 'hint', text: 'The address can’t change while the site is published. Unpublish it first to change it.' }
      : status.kind === 'checking'
        ? { tone: 'hint', text: 'Checking…' }
        : status.kind === 'available'
          ? { tone: 'ok', text: current && value === current ? 'This is your current address.' : 'Available ✓' }
          : status.kind === 'taken'
            ? { tone: 'error', text: 'That address is taken.' }
            : status.kind === 'invalid' || status.kind === 'error'
              ? { tone: status.kind === 'invalid' ? 'error' : 'hint', text: status.message }
              : { tone: 'hint', text: '3–50 lowercase letters, numbers and dashes.' };

  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        Web address
      </label>
      <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <span className="muted" aria-hidden="true" style={{ whiteSpace: 'nowrap' }}>
          {host}/
        </span>
        <input
          id={id}
          className="input"
          value={value}
          onChange={(e) => onChange(normalizeSlugInput(e.target.value))}
          onBlur={() => onChange(value.replace(/-+$/, ''))}
          maxLength={SLUG_MAX}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          readOnly={locked}
          aria-readonly={locked || undefined}
          aria-invalid={message.tone === 'error' ? true : undefined}
          aria-describedby={`${id}-status`}
        />
      </div>
      <p
        id={`${id}-status`}
        className={message.tone === 'error' ? 'field-error' : 'hint'}
        style={message.tone === 'ok' ? { color: 'var(--success)' } : undefined}
        aria-live="polite"
      >
        {message.text}
      </p>
      {status.kind === 'taken' && status.suggestion && !locked ? (
        <div>
          <button type="button" className="btn btn-secondary btn-small" onClick={() => onChange(status.suggestion!)}>
            Use {status.suggestion}
          </button>
        </div>
      ) : null}
    </div>
  );
}
