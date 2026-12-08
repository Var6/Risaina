'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { createEvent, deleteEvent, updateEvent } from '@/app/dashboard/actions';
import { emptyValues, type EventFormValues, newRow, payloadFromValues, valuesFromEvent } from '@/lib/event-form';
import { EVENT_KINDS, kindPreset, LIMITS } from '@/lib/events';
import { timeZoneLabel } from '@/lib/time';
import type { CelebrationEvent } from '@/lib/types';
import { SLOW_TEXT, usePendingAction } from './usePendingAction';
import styles from '@/app/dashboard/dashboard.module.css';

interface Props {
  celebrationId: string;
  celebrationSlug: string;
  timeZone: string;
  event?: CelebrationEvent;
  /**
   * The event's version after a change made beside this form (stage 10: the invitation section saves on its own).
   * Only that one field changed, so the form's own edits stay valid and its next Save uses this version.
   */
  latestVersion?: number;
}

export function EventForm({ celebrationId, celebrationSlug, timeZone, event, latestVersion }: Props) {
  const id = useId();
  const router = useRouter();
  const editing = Boolean(event);
  const [values, setValues] = useState<EventFormValues>(() => (event ? valuesFromEvent(event, timeZone) : emptyValues()));
  const [version, setVersion] = useState(event?.version);
  const [seenLatest, setSeenLatest] = useState(latestVersion);
  if (latestVersion !== seenLatest) {
    setSeenLatest(latestVersion);
    if (latestVersion !== undefined) setVersion(latestVersion);
  }
  const [problem, setProblem] = useState<{ field: string; message: string } | null>(null);
  const [error, setError] = useState<{ code: string; message: string; latest?: CelebrationEvent } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { pending, slow, run } = usePendingAction();
  const fid = (name: string) => `${id}-${name}`;
  const tzLabel = timeZoneLabel(timeZone);

  function set<K extends keyof EventFormValues>(key: K, value: EventFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
  }

  function pickKind(kind: string) {
    setValues((v) => {
      // Follow the kind with the title while the title is still a preset (or empty).
      const presetTitles = EVENT_KINDS.map((k) => k.title);
      const title = !v.title.trim() || presetTitles.includes(v.title.trim()) ? kindPreset(kind).title : v.title;
      return { ...v, kind, title };
    });
  }

  function updateRow(key: string, patch: Partial<EventFormValues['schedule'][number]>) {
    setValues((v) => ({ ...v, schedule: v.schedule.map((r) => (r.key === key ? { ...r, ...patch } : r)) }));
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const result = payloadFromValues(values, timeZone);
    if (!result.ok) {
      setProblem({ field: result.field, message: result.message });
      const target = result.field.startsWith('schedule-') ? `${fid(result.field)}-time` : fid(result.field);
      document.getElementById(target)?.focus();
      return;
    }
    setProblem(null);
    run(async () => {
      const res = event
        ? await updateEvent(celebrationId, event.id, celebrationSlug, { ...result.payload, expectedVersion: version })
        : await createEvent(celebrationId, celebrationSlug, result.payload);
      // Success redirects back to the celebration.
      if (res && !res.ok) {
        setError({ code: res.code, message: res.message, latest: res.latest as CelebrationEvent | undefined });
      }
    });
  }

  function loadLatest() {
    if (!error?.latest) return;
    setValues(valuesFromEvent(error.latest, timeZone));
    setVersion(error.latest.version);
    setError(null);
  }

  function keepMine() {
    if (!error?.latest) return;
    setVersion(error.latest.version);
    setError(null);
  }

  function onDelete() {
    if (!event) return;
    run(async () => {
      const res = await deleteEvent(celebrationId, event.id, celebrationSlug);
      if (res.ok) router.push(`/dashboard/${celebrationId}#events`);
      else setError({ code: res.code, message: res.message });
    });
  }

  const err = (field: string) => (problem?.field === field ? problem.message : null);
  const errProps = (field: string) =>
    problem?.field === field ? { 'aria-invalid': true as const, 'aria-describedby': `${fid(field)}-error` } : {};
  const errText = (field: string) =>
    err(field) ? (
      <p className="field-error" id={`${fid(field)}-error`}>
        {err(field)}
      </p>
    ) : null;

  return (
    <form className="form" onSubmit={onSubmit} noValidate aria-busy={pending}>
      <section className="card stack-sm" aria-labelledby={fid('what')}>
        <h2 className="card-title" id={fid('what')}>
          What
        </h2>
        <fieldset className="fieldset">
          <legend className="visually-hidden">Kind of event</legend>
          <div className={styles.kinds} id={fid('kind')}>
            {EVENT_KINDS.map((k) => (
              <label key={k.kind} className={styles.kind}>
                <input type="radio" name="kind" value={k.kind} checked={values.kind === k.kind} onChange={() => pickKind(k.kind)} />
                <span>
                  <span aria-hidden="true">{k.emoji}</span> {k.label}
                </span>
              </label>
            ))}
            {!EVENT_KINDS.some((k) => k.kind === values.kind) ? (
              <label className={styles.kind}>
                <input type="radio" name="kind" value={values.kind} checked readOnly />
                <span>✨ {values.kind}</span>
              </label>
            ) : null}
          </div>
          {errText('kind')}
        </fieldset>

        <div className="field">
          <label className="label" htmlFor={fid('title')}>
            Event name
          </label>
          <input
            id={fid('title')}
            className="input"
            value={values.title}
            maxLength={LIMITS.title}
            onChange={(e) => set('title', e.target.value)}
            placeholder="e.g. Mehendi by the lake"
            {...errProps('title')}
          />
          {errText('title')}
        </div>

        <div className="field">
          <label className="label" htmlFor={fid('description')}>
            Description <span className="optional">(optional)</span>
          </label>
          <textarea
            id={fid('description')}
            className="textarea"
            style={{ minHeight: 96 }}
            value={values.description}
            maxLength={LIMITS.description}
            onChange={(e) => set('description', e.target.value)}
          />
        </div>
      </section>

      <section className="card stack-sm" aria-labelledby={fid('when')}>
        <h2 className="card-title" id={fid('when')}>
          When
        </h2>
        <p className="hint">Times are in {tzLabel}, the celebration&apos;s time zone. Guests see them the same way.</p>
        <div className="field-row">
          <div className="field">
            <label className="label" htmlFor={fid('date')}>
              Date
            </label>
            <input id={fid('date')} type="date" className="input" value={values.date} onChange={(e) => set('date', e.target.value)} {...errProps('date')} />
            {errText('date')}
          </div>
          <div className="field">
            <label className="label" htmlFor={fid('start')}>
              Starts at
            </label>
            <input id={fid('start')} type="time" className="input" value={values.start} onChange={(e) => set('start', e.target.value)} {...errProps('start')} />
            {errText('start')}
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label className="label" htmlFor={fid('end')}>
              Ends at <span className="optional">(optional)</span>
            </label>
            <input id={fid('end')} type="time" className="input" value={values.end} onChange={(e) => set('end', e.target.value)} {...errProps('end')} />
            {errText('end')}
          </div>
          <div className="field">
            <label className="label" htmlFor={fid('endDate')}>
              End date <span className="optional">(if another day)</span>
            </label>
            <input id={fid('endDate')} type="date" className="input" value={values.endDate} min={values.date || undefined} onChange={(e) => set('endDate', e.target.value)} />
          </div>
        </div>
        {values.end && !values.endDate && values.start && values.end <= values.start ? (
          <p className="hint" role="status">
            Ends the next day.
          </p>
        ) : null}
      </section>

      <section className="card stack-sm" aria-labelledby={fid('where')}>
        <h2 className="card-title" id={fid('where')}>
          Where
        </h2>
        <div className="field">
          <label className="label" htmlFor={fid('venueName')}>
            Venue <span className="optional">(optional)</span>
          </label>
          <input id={fid('venueName')} className="input" value={values.venueName} maxLength={LIMITS.venue} onChange={(e) => set('venueName', e.target.value)} placeholder="The Leela Palace" />
        </div>
        <div className="field">
          <label className="label" htmlFor={fid('venueAddress')}>
            Address <span className="optional">(optional)</span>
          </label>
          <textarea
            id={fid('venueAddress')}
            className="textarea"
            style={{ minHeight: 72 }}
            value={values.venueAddress}
            maxLength={LIMITS.venue}
            onChange={(e) => set('venueAddress', e.target.value)}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor={fid('mapUrl')}>
            Map link <span className="optional">(optional)</span>
          </label>
          <input
            id={fid('mapUrl')}
            className="input"
            type="url"
            inputMode="url"
            value={values.mapUrl}
            maxLength={LIMITS.mapUrl}
            onChange={(e) => set('mapUrl', e.target.value)}
            placeholder="https://maps.app.goo.gl/…"
            {...errProps('mapUrl')}
          />
          {err('mapUrl') ? null : <p className="hint">Paste a Google Maps share link so guests can find their way.</p>}
          {errText('mapUrl')}
        </div>
      </section>

      <section className="card stack-sm" aria-labelledby={fid('schedule-title')}>
        <h2 className="card-title" id={fid('schedule-title')}>
          Schedule <span className="optional small">(optional)</span>
        </h2>
        <p className="hint">The moments of the day: arrival, the baraat, pheras, dinner…</p>
        {values.schedule.length > 0 ? (
          <ol className="stack-sm" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {values.schedule.map((row, index) => (
              <li key={row.key} className={styles.scheduleRow}>
                <div className="field">
                  <label className="label" htmlFor={`${fid(`schedule-${row.key}`)}-time`}>
                    Time
                  </label>
                  <input
                    id={`${fid(`schedule-${row.key}`)}-time`}
                    type="time"
                    className="input"
                    value={row.time}
                    onChange={(e) => updateRow(row.key, { time: e.target.value })}
                    aria-invalid={problem?.field === `schedule-${row.key}` ? true : undefined}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor={`${fid(`schedule-${row.key}`)}-title`}>
                    What happens
                  </label>
                  <input
                    id={`${fid(`schedule-${row.key}`)}-title`}
                    className="input"
                    value={row.title}
                    maxLength={LIMITS.scheduleTitle}
                    onChange={(e) => updateRow(row.key, { title: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor={`${fid(`schedule-${row.key}`)}-note`}>
                    Note <span className="optional">(optional)</span>
                  </label>
                  <input
                    id={`${fid(`schedule-${row.key}`)}-note`}
                    className="input"
                    value={row.note}
                    maxLength={LIMITS.scheduleNote}
                    onChange={(e) => updateRow(row.key, { note: e.target.value })}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={() => set('schedule', values.schedule.filter((r) => r.key !== row.key))}
                  aria-label={`Remove schedule item ${index + 1}`}
                >
                  ✕
                </button>
              </li>
            ))}
          </ol>
        ) : null}
        {problem?.field.startsWith('schedule') ? (
          <p className="field-error" role="alert">
            {problem.message}
          </p>
        ) : null}
        <div>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => set('schedule', [...values.schedule, newRow()])}
            disabled={values.schedule.length >= LIMITS.scheduleRows}
          >
            + Add a moment
          </button>
        </div>
      </section>

      <section className="card stack-sm" aria-labelledby={fid('details')}>
        <h2 className="card-title" id={fid('details')}>
          Details
        </h2>
        <div className="field">
          <label className="label" htmlFor={fid('dressCode')}>
            Dress code <span className="optional">(optional)</span>
          </label>
          <input
            id={fid('dressCode')}
            className="input"
            value={values.dressCode}
            maxLength={LIMITS.dressCode}
            onChange={(e) => set('dressCode', e.target.value)}
            placeholder="Shades of yellow"
          />
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={values.rsvpOpen}
            onChange={(e) => set('rsvpOpen', e.target.checked)}
            aria-describedby={fid('rsvpHint')}
          />
          <span className="check-text">
            <strong>Let guests reply online (RSVP)</strong>
            <span className="hint" id={fid('rsvpHint')}>
              Your site and this event’s page show a short form: guests say if they’re coming and how many. You see every
              reply under RSVPs. Turn it off to stop taking replies.
            </span>
          </span>
        </label>
        {values.rsvpOpen ? (
          <fieldset className="fieldset" aria-describedby={fid('deadlineHint')}>
            <legend>Last day to reply <span className="optional">(optional)</span></legend>
            <p className="hint" id={fid('deadlineHint')}>
              After this moment the form closes for this event. In {tzLabel}, wherever your guests are. Leave the date
              empty to keep replies open.
            </p>
            <div className="field-row">
              <div className="field">
                <label className="label" htmlFor={fid('deadline')}>
                  Date
                </label>
                <input
                  id={fid('deadline')}
                  type="date"
                  className="input"
                  value={values.deadlineDate}
                  onChange={(e) => set('deadlineDate', e.target.value)}
                  {...errProps('deadline')}
                />
                {errText('deadline')}
              </div>
              <div className="field">
                <label className="label" htmlFor={fid('deadlineTime')}>
                  Time
                </label>
                <input
                  id={fid('deadlineTime')}
                  type="time"
                  className="input"
                  value={values.deadlineTime}
                  onChange={(e) => set('deadlineTime', e.target.value)}
                />
              </div>
            </div>
            {values.deadlineDate ? (
              <button type="button" className="btn btn-ghost btn-small" onClick={() => set('deadlineDate', '')}>
                Clear the date
              </button>
            ) : null}
          </fieldset>
        ) : null}
      </section>

      {error ? (
        <div className={`alert ${error.code === 'version_conflict' ? 'alert-warning' : 'alert-error'}`} role="alert">
          <p>
            {error.code === 'version_conflict'
              ? 'Your partner (or another tab) saved this event while you were editing.'
              : error.message}
          </p>
          {error.code === 'version_conflict' && error.latest ? (
            <div className="row">
              <button type="button" className="btn btn-secondary btn-small" onClick={loadLatest}>
                Load their version
              </button>
              <button type="button" className="btn btn-ghost btn-small" onClick={keepMine}>
                Keep mine (save again to overwrite)
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={`${styles.formActions} ${styles.sticky}`} style={{ background: 'color-mix(in srgb, var(--bg) 94%, transparent)' }}>
        <button className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          {pending ? 'Saving…' : editing ? 'Save event' : 'Add event'}
        </button>
        <a className="btn btn-ghost" href={`/dashboard/${celebrationId}#events`}>
          Cancel
        </a>
        {editing ? (
          confirmDelete ? (
            <>
              <button type="button" className="btn btn-danger" onClick={onDelete} disabled={pending}>
                Delete event
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)}>
                Keep it
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => setConfirmDelete(true)}>
              Delete…
            </button>
          )
        ) : null}
      </div>
      {slow ? (
        <p className="hint" role="status">
          {SLOW_TEXT}
        </p>
      ) : null}
    </form>
  );
}
