'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { GIFT_LIMITS } from '@/lib/gifts';
import {
  checkGoalForm,
  GOAL_FIELD_ORDER,
  type GoalBody,
  type GoalFieldErrors,
  type GoalFormValues,
  PROGRESS_DISPLAY_OPTIONS,
} from '@/lib/gifts-admin';
import { formatRupees, rupeesToPaise } from '@/lib/money';
import { REGISTRY_LIMITS } from '@/lib/registry';
import { previewImageUrl } from '@/lib/registry-admin';
import { sameApartFromImage } from '@/lib/media-admin';
import { PictureUpload, type PictureSlot } from '../photos/PictureUpload';
import styles from '@/app/dashboard/dashboard.module.css';

/** Add or edit one money goal. Checks the fields like the API does; the target is typed in rupees. */
export function GoalForm({
  initial,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
  picture,
}: {
  initial: GoalFormValues;
  submitLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (body: GoalBody) => void;
  onCancel: () => void;
  /** Stage 10: "Upload a picture" (absent on a server without photo uploads). */
  picture?: PictureSlot;
}) {
  const id = useId();
  const [values, setValues] = useState<GoalFormValues>(initial);
  const [seenInitial, setSeenInitial] = useState(initial);
  const [errors, setErrors] = useState<GoalFieldErrors>({});
  const [imageFailed, setImageFailed] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  // Newer details from the server (after a version conflict): show them. Compared by content, so the list
  // re-rendering around the form (an uploaded picture, a status line) never wipes what's being typed.
  if (initial !== seenInitial && !sameApartFromImage(initial, seenInitial)) {
    setSeenInitial(initial);
    setValues(initial);
  }

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  function set<K extends keyof GoalFormValues>(key: K, value: GoalFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    const linked: Array<keyof GoalFormValues> = key === 'target' ? ['target', 'progressDisplay'] : [key];
    if (linked.some((k) => errors[k])) setErrors((e) => ({ ...e, ...Object.fromEntries(linked.map((k) => [k, undefined])) }));
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const result = checkGoalForm(values);
    if (!result.ok) {
      setErrors(result.errors);
      const first = GOAL_FIELD_ORDER.find((k) => result.errors[k]);
      if (first) document.getElementById(first === 'progressDisplay' ? `${id}-pd-${values.progressDisplay}` : `${id}-${first}`)?.focus();
      return;
    }
    onSubmit(result.body);
  }

  const field = (key: keyof GoalFormValues, hint = false) => {
    const described = [hint ? `${id}-${key}-hint` : null, errors[key] ? `${id}-${key}-error` : null].filter(Boolean).join(' ');
    return { id: `${id}-${key}`, 'aria-invalid': errors[key] ? true : undefined, 'aria-describedby': described || undefined };
  };
  const fieldError = (key: keyof GoalFormValues) =>
    errors[key] ? (
      <p className="field-error" id={`${id}-${key}-error`}>
        {errors[key]}
      </p>
    ) : null;

  const preview = previewImageUrl(values.imageUrl);
  const target = rupeesToPaise(values.target);

  return (
    <form className="form" onSubmit={submit} noValidate aria-busy={pending}>
      <div className="field">
        <label className="label" htmlFor={`${id}-title`}>
          Goal
        </label>
        <input
          ref={titleRef}
          className="input"
          value={values.title}
          maxLength={GIFT_LIMITS.goalTitle}
          placeholder="Honeymoon in Goa, our first home, a new sofa…"
          onChange={(e) => set('title', e.target.value)}
          {...field('title')}
        />
        {fieldError('title')}
      </div>

      <div className="field">
        <label className="label" htmlFor={`${id}-target`}>
          Target in rupees <span className="optional">(optional)</span>
        </label>
        <input
          className="input"
          inputMode="decimal"
          value={values.target}
          maxLength={16}
          placeholder="50,000"
          onChange={(e) => set('target', e.target.value)}
          {...field('target', true)}
        />
        <p className="hint" id={`${id}-target-hint`}>
          {target.ok && target.paise !== null ? `Target: ${formatRupees(target.paise)}.` : 'Leave it empty if there’s no particular amount.'}
        </p>
        {fieldError('target')}
      </div>

      <fieldset className="fieldset" aria-describedby={errors.progressDisplay ? `${id}-progressDisplay-error` : undefined}>
        <legend>What guests see of the progress</legend>
        <p className="hint">Only gifts you’ve marked received count. Guests never see who gave or how much.</p>
        {PROGRESS_DISPLAY_OPTIONS.map((option) => (
          <label key={option.value} className="check">
            <input
              id={`${id}-pd-${option.value}`}
              type="radio"
              name={`${id}-pd`}
              checked={values.progressDisplay === option.value}
              onChange={() => set('progressDisplay', option.value)}
            />
            <span className="check-text">
              <strong>{option.label}</strong>
              <span className="hint">{option.hint}</span>
            </span>
          </label>
        ))}
        {fieldError('progressDisplay')}
      </fieldset>

      <div className="field">
        <label className="label" htmlFor={`${id}-imageUrl`}>
          Picture link <span className="optional">(optional)</span>
        </label>
        <input
          className="input"
          type="url"
          inputMode="url"
          value={values.imageUrl}
          maxLength={REGISTRY_LIMITS.url}
          placeholder="https://…"
          onChange={(e) => {
            set('imageUrl', e.target.value);
            setImageFailed(null);
          }}
          {...field('imageUrl', true)}
        />
        <div className={styles.preview}>
          {preview && imageFailed !== preview ? (
            // The couple's own external link, shown as guests will see it: a plain <img>, no referrer.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className={styles.previewImage}
              src={preview}
              alt={`Preview of the picture for ${values.title.trim() || 'this goal'}`}
              referrerPolicy="no-referrer"
              onError={() => setImageFailed(preview)}
            />
          ) : (
            <div className={styles.previewEmpty} aria-hidden="true">
              {preview ? 'Can’t load' : 'No picture'}
            </div>
          )}
          <p className="hint" id={`${id}-imageUrl-hint`} aria-live="polite">
            {preview && imageFailed === preview
              ? 'We couldn’t load a picture from this link. Copy the picture’s own address (right-click or long-press it).'
              : 'A picture of the place or the thing, from anywhere online. Risaina links to it and never copies it.'}
          </p>
        </div>
        {fieldError('imageUrl')}
      </div>

      {picture ? (
        <PictureUpload
          slot={picture}
          name={values.title.trim() || 'this goal'}
          onUploaded={() => {
            // The API keeps the upload or the link, never both: the link is cleared to match.
            setValues((v) => ({ ...v, imageUrl: '' }));
            setImageFailed(null);
          }}
        />
      ) : null}

      <div className="field">
        <label className="label" htmlFor={`${id}-description`}>
          Note for guests <span className="optional">(optional)</span>
        </label>
        <textarea
          className="textarea"
          style={{ minHeight: 88 }}
          value={values.description}
          maxLength={GIFT_LIMITS.goalDescription}
          placeholder="A week by the sea after all the celebrations…"
          onChange={(e) => set('description', e.target.value)}
          {...field('description')}
        />
        {fieldError('description')}
      </div>

      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}

      <div className={styles.guestActions}>
        <button type="submit" className="btn btn-primary btn-small" disabled={pending}>
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          {submitLabel}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={onCancel} disabled={pending}>
          Cancel
        </button>
      </div>
    </form>
  );
}
