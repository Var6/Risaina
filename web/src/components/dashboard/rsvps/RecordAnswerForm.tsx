'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { recordAnswer } from '@/app/dashboard/rsvps-actions';
import { GIFT_INTENTS, GIFT_LABELS, RSVP_LIMITS, RSVP_STATUSES, STATUS_LABELS } from '@/lib/rsvp';
import { type AnswerFormValues, answerBodyFrom, type DirectoryGuest, isInvited } from '@/lib/rsvp-admin';
import type { Rsvp, RsvpGuest } from '@/lib/types';
import { SLOW_TEXT, usePendingAction } from '../usePendingAction';
import styles from '@/app/dashboard/dashboard.module.css';

const MATCHES = 50;

/**
 * "Record an answer" (stage 5): the couple notes a reply they got by phone or in person. PUT, so recording again
 * for the same guest and event updates it. With `fixed`, it changes one existing reply.
 */
export function RecordAnswerForm({
  celebrationId,
  directory,
  events,
  fixed,
  onCancel,
  onSaved,
}: {
  celebrationId: string;
  directory: DirectoryGuest[];
  events: Array<{ id: string; title: string }>;
  fixed?: { guest: Pick<RsvpGuest, 'id' | 'name'>; eventId: string; rsvp: Rsvp; partySizeMax?: number };
  onCancel: () => void;
  onSaved: (guestName: string) => void | Promise<void>;
}) {
  const id = useId();
  const [search, setSearch] = useState('');
  const [values, setValues] = useState<AnswerFormValues>(() =>
    fixed
      ? {
          guestId: fixed.guest.id,
          eventId: fixed.eventId,
          status: fixed.rsvp.status,
          partySize: String(Math.max(1, fixed.rsvp.partySize)),
          giftIntent: fixed.rsvp.giftIntent ?? 'undecided',
          message: fixed.rsvp.message ?? '',
          dietary: fixed.rsvp.dietary ?? '',
        }
      : { guestId: '', eventId: events.length === 1 ? events[0].id : '', status: '', partySize: '1', giftIntent: 'undecided', message: '', dietary: '' },
  );
  const [problem, setProblem] = useState<{ field: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { pending, slow, run } = usePendingAction();
  const startId = `${id}-${fixed ? `status-${fixed.rsvp.status}` : 'search'}`;

  useEffect(() => {
    document.getElementById(startId)?.focus();
  }, [startId]);

  const guest = directory.find((g) => g.id === values.guestId);
  const max = Math.min(RSVP_LIMITS.partySize, fixed?.partySizeMax ?? guest?.partySizeMax ?? RSVP_LIMITS.partySize);
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? directory.filter((g) => g.name.toLowerCase().includes(q) || (g.household ?? '').toLowerCase().includes(q) || (g.phone ?? '').includes(q))
      : directory;
    return list.slice(0, MATCHES);
  }, [directory, search]);
  const guestEvents = guest ? events.filter((e) => isInvited(guest, e.id)) : events;
  const fid = (name: string) => `${id}-${name}`;

  function set<K extends keyof AnswerFormValues>(key: K, value: AnswerFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    if (problem?.field === key || (key === 'guestId' && problem?.field === 'guest') || (key === 'eventId' && problem?.field === 'event')) {
      setProblem(null);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const result = answerBodyFrom(values, max);
    if (!result.ok) {
      setProblem({ field: result.field, message: result.message });
      document.getElementById(fid(result.field === 'status' ? 'status-attending' : result.field))?.focus();
      return;
    }
    setProblem(null);
    const name = fixed?.guest.name ?? guest?.name ?? 'The guest';
    run(async () => {
      const res = await recordAnswer(celebrationId, values.guestId, values.eventId, result.body);
      if (res.ok) await onSaved(name);
      else setError(res.message);
    });
  }

  const err = (field: string) =>
    problem?.field === field ? (
      <p className="field-error" id={`${fid(field)}-error`}>
        {problem.message}
      </p>
    ) : null;
  const errProps = (field: string) =>
    problem?.field === field ? { 'aria-invalid': true as const, 'aria-describedby': `${fid(field)}-error` } : {};

  return (
    <form className="stack-sm" onSubmit={submit} noValidate aria-busy={pending}>
      {fixed ? (
        <p className="hint">
          Changing {fixed.guest.name}’s answer for the {events.find((e) => e.id === fixed.eventId)?.title ?? 'event'}.
        </p>
      ) : (
        <div className="field-row">
          <div className="field">
            <label className="label" htmlFor={fid('search')}>
              Find a guest
            </label>
            <input
              id={fid('search')}
              className="input"
              type="search"
              value={search}
              maxLength={120}
              autoComplete="off"
              aria-describedby={fid('search-hint')}
              onChange={(e) => setSearch(e.target.value)}
            />
            <p className="hint" id={fid('search-hint')}>
              Name, family or phone. {matches.length} {matches.length === 1 ? 'match' : 'matches'}
              {matches.length === MATCHES ? ' shown; type more to narrow it down' : ''}.
            </p>
          </div>
          <div className="field">
            <label className="label" htmlFor={fid('guest')}>
              Guest
            </label>
            <select
              id={fid('guest')}
              className="select"
              value={values.guestId}
              onChange={(e) => {
                const next = directory.find((g) => g.id === e.target.value);
                setValues((v) => ({
                  ...v,
                  guestId: e.target.value,
                  // Keep the event only if the new guest is invited to it.
                  eventId: next && v.eventId && !isInvited(next, v.eventId) ? '' : v.eventId,
                }));
                if (problem?.field === 'guest') setProblem(null);
              }}
              {...errProps('guest')}
            >
              <option value="">Choose a guest</option>
              {guest && !matches.includes(guest) ? <option value={guest.id}>{guest.name}</option> : null}
              {matches.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                  {g.household ? ` (${g.household})` : ''}
                </option>
              ))}
            </select>
            {err('guest')}
          </div>
        </div>
      )}

      {!fixed ? (
        <div className="field">
          <label className="label" htmlFor={fid('event')}>
            Event
          </label>
          <select id={fid('event')} className="select" value={values.eventId} onChange={(e) => set('eventId', e.target.value)} {...errProps('event')}>
            <option value="">Choose an event</option>
            {guestEvents.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
          {err('event')}
        </div>
      ) : null}

      <fieldset className="fieldset" {...(problem?.field === 'status' ? { 'aria-describedby': `${fid('status')}-error` } : {})}>
        <legend>Their answer</legend>
        <div className={styles.guestActions}>
          {RSVP_STATUSES.map((s) => (
            <label key={s} className="check" style={{ minHeight: 'var(--tap)' }}>
              <input
                id={fid(`status-${s}`)}
                type="radio"
                name={fid('status')}
                value={s}
                checked={values.status === s}
                onChange={() => set('status', s)}
              />
              <span className="check-text">{STATUS_LABELS[s]}</span>
            </label>
          ))}
        </div>
        {err('status')}
      </fieldset>

      <div className="field-row">
        {values.status && values.status !== 'declined' ? (
          <div className="field">
            <label className="label" htmlFor={fid('partySize')}>
              How many people
            </label>
            <select id={fid('partySize')} className="select" value={values.partySize} onChange={(e) => set('partySize', e.target.value)} {...errProps('partySize')}>
              {Array.from({ length: Math.max(1, max) }, (_, i) => String(i + 1)).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            {err('partySize')}
          </div>
        ) : null}
        <div className="field">
          <label className="label" htmlFor={fid('giftIntent')}>
            Planning a gift?
          </label>
          <select
            id={fid('giftIntent')}
            className="select"
            value={values.giftIntent}
            onChange={(e) => set('giftIntent', e.target.value as AnswerFormValues['giftIntent'])}
          >
            {GIFT_INTENTS.map((g) => (
              <option key={g} value={g}>
                {GIFT_LABELS[g]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="field">
        <label className="label" htmlFor={fid('dietary')}>
          Dietary needs <span className="optional">(optional)</span>
        </label>
        <input
          id={fid('dietary')}
          className="input"
          value={values.dietary}
          maxLength={RSVP_LIMITS.dietary}
          onChange={(e) => set('dietary', e.target.value)}
          {...errProps('dietary')}
        />
        {err('dietary')}
      </div>
      <div className="field">
        <label className="label" htmlFor={fid('message')}>
          Message or note <span className="optional">(optional)</span>
        </label>
        <textarea
          id={fid('message')}
          className="textarea"
          rows={2}
          value={values.message}
          maxLength={RSVP_LIMITS.message}
          onChange={(e) => set('message', e.target.value)}
          {...errProps('message')}
        />
        {err('message')}
      </div>

      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}
      <div className="row">
        <button type="submit" className="btn btn-primary btn-small" disabled={pending}>
          {pending ? 'Saving…' : 'Save answer'}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {slow ? (
        <p className="hint" role="status">
          {SLOW_TEXT}
        </p>
      ) : null}
    </form>
  );
}
