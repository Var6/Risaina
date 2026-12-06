'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { type GuestBody, type GuestFieldErrors, type GuestFormValues, GUEST_LIMITS, guestBodyFrom } from '@/lib/guests';
import styles from '@/app/dashboard/dashboard.module.css';

/** Add or edit one guest. Checks the fields like the API does before sending. */
export function GuestForm({
  initial,
  events,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  initial: GuestFormValues;
  events: Array<{ id: string; title: string }>;
  submitLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (body: GuestBody) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [values, setValues] = useState<GuestFormValues>(initial);
  const [seenInitial, setSeenInitial] = useState(initial);
  const [errors, setErrors] = useState<GuestFieldErrors>({});
  const nameRef = useRef<HTMLInputElement>(null);

  // Newer details from the server (after a version conflict): show them.
  if (initial !== seenInitial) {
    setSeenInitial(initial);
    setValues(initial);
  }

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const allEvents = values.eventIds.length === 0;

  function set<K extends keyof GuestFormValues>(key: K, value: GuestFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  }

  function toggleEvent(eventId: string, checked: boolean) {
    const next = checked ? [...values.eventIds, eventId] : values.eventIds.filter((e) => e !== eventId);
    // Choosing every event is the same as "all events", which also covers events added later.
    set('eventIds', next.length === events.length ? [] : next);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const result = guestBodyFrom(values);
    if (!result.ok) {
      setErrors(result.errors);
      const first = (['name', 'phone', 'email', 'household', 'partySizeMax', 'notes'] as const).find((k) => result.errors[k]);
      if (first) document.getElementById(`${id}-${first}`)?.focus();
      return;
    }
    onSubmit(result.body);
  }

  const field = (key: keyof GuestFormValues) => ({
    id: `${id}-${key}`,
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `${id}-${key}-error` : undefined,
  });
  const fieldError = (key: keyof GuestFormValues) =>
    errors[key] ? (
      <p className="field-error" id={`${id}-${key}-error`}>
        {errors[key]}
      </p>
    ) : null;

  return (
    <form className="form" onSubmit={submit} noValidate aria-busy={pending}>
      <div className="field">
        <label className="label" htmlFor={`${id}-name`}>
          Name
        </label>
        <input
          ref={nameRef}
          className="input"
          value={values.name}
          maxLength={GUEST_LIMITS.name}
          autoComplete="off"
          onChange={(e) => set('name', e.target.value)}
          {...field('name')}
        />
        {fieldError('name')}
      </div>

      <div className="field-row">
        <div className="field">
          <label className="label" htmlFor={`${id}-household`}>
            Family or household <span className="optional">(optional)</span>
          </label>
          <input
            className="input"
            value={values.household}
            maxLength={GUEST_LIMITS.household}
            placeholder="The Sharma family"
            autoComplete="off"
            onChange={(e) => set('household', e.target.value)}
            {...field('household')}
          />
          {fieldError('household')}
        </div>
        <div className="field">
          <label className="label" htmlFor={`${id}-partySizeMax`}>
            Up to how many guests?
          </label>
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={1}
            max={GUEST_LIMITS.partySizeMax}
            value={values.partySizeMax}
            onChange={(e) => set('partySizeMax', e.target.value)}
            {...field('partySizeMax')}
            aria-describedby={errors.partySizeMax ? `${id}-partySizeMax-error` : `${id}-party-hint`}
          />
          <p className="hint" id={`${id}-party-hint`}>
            1 for one person; more for a family or a plus-one.
          </p>
          {fieldError('partySizeMax')}
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label className="label" htmlFor={`${id}-phone`}>
            Phone <span className="optional">(optional)</span>
          </label>
          <input
            className="input"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={values.phone}
            maxLength={GUEST_LIMITS.phone}
            onChange={(e) => set('phone', e.target.value)}
            {...field('phone')}
          />
          {fieldError('phone')}
        </div>
        <div className="field">
          <label className="label" htmlFor={`${id}-email`}>
            Email <span className="optional">(optional)</span>
          </label>
          <input
            className="input"
            type="email"
            inputMode="email"
            autoComplete="off"
            value={values.email}
            maxLength={GUEST_LIMITS.email}
            onChange={(e) => set('email', e.target.value)}
            {...field('email')}
          />
          {fieldError('email')}
        </div>
      </div>

      {events.length > 1 ? (
        <fieldset className="fieldset">
          <legend>Invited to</legend>
          <label className="check">
            <input type="checkbox" checked={allEvents} onChange={(e) => set('eventIds', e.target.checked ? [] : [events[0].id])} />
            <span className="check-text">
              <strong>All events</strong>
              <span className="hint">Including any you add later.</span>
            </span>
          </label>
          {!allEvents ? (
            <div className={styles.eventChecks}>
              {events.map((event) => (
                <label key={event.id} className="check">
                  <input
                    type="checkbox"
                    checked={values.eventIds.includes(event.id)}
                    onChange={(e) => toggleEvent(event.id, e.target.checked)}
                  />
                  <span className="check-text">{event.title}</span>
                </label>
              ))}
            </div>
          ) : null}
          <p className="hint">Their personal page shows only these events. Your public link still shows everything.</p>
        </fieldset>
      ) : null}

      <div className="field">
        <label className="label" htmlFor={`${id}-notes`}>
          Notes <span className="optional">(optional, only you two see these)</span>
        </label>
        <textarea
          className="textarea"
          style={{ minHeight: 80 }}
          value={values.notes}
          maxLength={GUEST_LIMITS.notes}
          onChange={(e) => set('notes', e.target.value)}
          {...field('notes')}
        />
        {fieldError('notes')}
      </div>

      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}

      <div className={styles.formActions}>
        <button className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          {pending ? 'Saving…' : submitLabel}
        </button>
        <button className="btn btn-ghost" type="button" onClick={onCancel} disabled={pending}>
          Cancel
        </button>
      </div>
    </form>
  );
}
