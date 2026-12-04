'use client';

import { useEffect, useId, useState } from 'react';
import { createCelebration } from '@/app/dashboard/actions';
import { LIMITS } from '@/lib/events';
import { SLUG_PROBLEM_TEXT, slugFromNames, slugProblem } from '@/lib/slug';
import { DEFAULT_TIME_ZONE, localTimeZone } from '@/lib/time';
import { SlugField } from './SlugField';
import { TimeZoneSelect, type ZoneOption } from './TimeZoneSelect';
import { SLOW_TEXT, usePendingAction } from './usePendingAction';
import styles from '@/app/dashboard/dashboard.module.css';

export function NewCelebrationForm({ host, zones }: { host: string; zones: ZoneOption[] }) {
  const id = useId();
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [title, setTitle] = useState('');
  const [titleEdited, setTitleEdited] = useState(false);
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [timeZone, setTimeZone] = useState(DEFAULT_TIME_ZONE);
  const [story, setStory] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ a?: string; b?: string; title?: string }>({});
  const { pending, slow, run } = usePendingAction();

  // The browser's own zone is the best default (read after mount so the server render matches).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of a browser-only value
    setTimeZone(localTimeZone());
  }, []);

  const suggestedTitle = a.trim() && b.trim() ? `${a.trim()} & ${b.trim()}` : a.trim() || b.trim();
  const shownTitle = titleEdited ? title : suggestedTitle;
  const shownSlug = slugEdited ? slug : slugFromNames(a, b);

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSlugError(null);
    const errors: typeof fieldErrors = {};
    if (!a.trim()) errors.a = 'Please enter a name.';
    if (!b.trim()) errors.b = 'Please enter a name.';
    if (!shownTitle.trim()) errors.title = 'Please give your site a title.';
    setFieldErrors(errors);
    const first = (['a', 'b', 'title'] as const).find((k) => errors[k]);
    if (first) {
      document.getElementById(`${id}-${first}`)?.focus();
      return;
    }
    const finalSlug = shownSlug.replace(/-+$/, '');
    if (finalSlug) {
      const problem = slugProblem(finalSlug);
      if (problem) {
        setSlugError(SLUG_PROBLEM_TEXT[problem]);
        document.getElementById(`${id}-slug`)?.focus();
        return;
      }
    }
    run(async () => {
      const res = await createCelebration({
        title: shownTitle,
        partnerNames: { a, b },
        slug: finalSlug || undefined,
        timeZone,
        story: story || null,
      });
      // On success the action redirects to the new celebration.
      if (res && !res.ok) {
        if (res.code === 'slug_taken') {
          setSlugError(res.suggestion ? `That address is taken. Try ${res.suggestion}.` : res.message);
          if (res.suggestion) {
            setSlug(res.suggestion);
            setSlugEdited(true);
          }
        } else {
          setError(res.message);
        }
      }
    });
  }

  return (
    <form className="form card" onSubmit={onSubmit} noValidate aria-busy={pending}>
      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}

      <fieldset className="fieldset">
        <legend>Your names</legend>
        <div className="field-row">
          <div className="field">
            <label className="label" htmlFor={`${id}-a`}>
              First partner
            </label>
            <input
              id={`${id}-a`}
              className="input"
              value={a}
              onChange={(e) => setA(e.target.value)}
              maxLength={LIMITS.name}
              placeholder="Aanya"
              autoComplete="off"
              aria-invalid={fieldErrors.a ? true : undefined}
              aria-describedby={fieldErrors.a ? `${id}-a-error` : undefined}
            />
            {fieldErrors.a ? (
              <p className="field-error" id={`${id}-a-error`}>
                {fieldErrors.a}
              </p>
            ) : null}
          </div>
          <div className="field">
            <label className="label" htmlFor={`${id}-b`}>
              Second partner
            </label>
            <input
              id={`${id}-b`}
              className="input"
              value={b}
              onChange={(e) => setB(e.target.value)}
              maxLength={LIMITS.name}
              placeholder="Kabir"
              autoComplete="off"
              aria-invalid={fieldErrors.b ? true : undefined}
              aria-describedby={fieldErrors.b ? `${id}-b-error` : undefined}
            />
            {fieldErrors.b ? (
              <p className="field-error" id={`${id}-b-error`}>
                {fieldErrors.b}
              </p>
            ) : null}
          </div>
        </div>
      </fieldset>

      <div className="field">
        <label className="label" htmlFor={`${id}-title`}>
          Site title
        </label>
        <input
          id={`${id}-title`}
          className="input"
          value={shownTitle}
          onChange={(e) => {
            setTitle(e.target.value);
            setTitleEdited(true);
          }}
          maxLength={LIMITS.title}
          placeholder="Aanya & Kabir"
          aria-invalid={fieldErrors.title ? true : undefined}
          aria-describedby={`${id}-title-hint${fieldErrors.title ? ` ${id}-title-error` : ''}`}
        />
        <p className="hint" id={`${id}-title-hint`}>
          Shown at the top of your site and in link previews.
        </p>
        {fieldErrors.title ? (
          <p className="field-error" id={`${id}-title-error`}>
            {fieldErrors.title}
          </p>
        ) : null}
      </div>

      <SlugField
        id={`${id}-slug`}
        value={shownSlug}
        onChange={(s) => {
          setSlug(s);
          setSlugEdited(true);
          setSlugError(null);
        }}
        host={host}
        externalError={slugError}
      />

      <TimeZoneSelect
        id={`${id}-tz`}
        value={timeZone}
        onChange={setTimeZone}
        zones={zones}
        hint="Event times are shown in this zone, for every guest. Pick the city where the celebrations happen."
      />

      <div className="field">
        <label className="label" htmlFor={`${id}-story`}>
          Your story <span className="optional">(optional)</span>
        </label>
        <textarea
          id={`${id}-story`}
          className="textarea"
          value={story}
          onChange={(e) => setStory(e.target.value)}
          maxLength={LIMITS.story}
          placeholder="How you met, or a few words for your guests."
        />
      </div>

      <div className={styles.formActions}>
        <button className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          {pending ? 'Creating…' : 'Create celebration'}
        </button>
        <span className="hint">It stays a private draft until you publish it.</span>
      </div>
      {slow ? (
        <p className="hint" role="status">
          {SLOW_TEXT}
        </p>
      ) : null}
    </form>
  );
}
