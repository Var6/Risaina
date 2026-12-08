'use client';

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useNow } from '@/components/useNow';
import { useSlowFlag } from '@/components/useSlowFlag';
import type { InvitationRsvpView } from '@/lib/invitation';
import {
  browserStorage,
  buildPersonalRsvpBody,
  buildPublicRsvpBody,
  checkRsvp,
  closedEventSlugs,
  createTokenStore,
  errorOrder,
  giftOptions,
  GIFT_LABELS,
  initialRsvpValues,
  isEventOpen,
  readRsvpResponse,
  replySummary,
  RSVP_LIMITS,
  RSVP_SLOW_MS,
  RSVP_SLOW_TEXT,
  RSVP_STATUSES,
  rsvpErrorMessage,
  type RsvpErrors,
  type RsvpFormValues,
  type RsvpResponseInput,
  type RsvpSendResult,
  sendWithRetry,
  STATUS_LABELS,
} from '@/lib/rsvp';
import type { MyRsvp, PublicRsvpResponse, PublicRsvpResult } from '@/lib/types';
import styles from './rsvp.module.css';

/**
 * The RSVP section (stage 5). A client component that templates place where it suits their design; the page
 * around it stays ISR-cached. It posts to the website's own route handlers (/api/rsvp…), which call the API
 * with the visitor's IP. Colours, fonts and corners come from the template's CSS variables (see rsvp.module.css).
 */

const tokens = createTokenStore(browserStorage);
const noop = () => () => {};

type Reply = { name: string | null; responses: PublicRsvpResponse[] };

async function post<T>(path: string, body: unknown): Promise<RsvpSendResult<T>> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    credentials: 'same-origin',
  });
  return readRsvpResponse<T>(res);
}

export function RsvpSection({ rsvp }: { rsvp: InvitationRsvpView }) {
  const id = useId();
  const now = useNow();
  const personal = rsvp.kind === 'personal';
  const [closed, setClosed] = useState<string[]>([]);
  /** The latest answers we know of: from the personal page, from "mine", or from the reply just sent. */
  const [reply, setReply] = useState<Reply | null>(() =>
    personal && rsvp.existing.length > 0 ? { name: rsvp.guestName, responses: rsvp.existing } : null,
  );
  const [view, setView] = useState<'form' | 'done'>(() => (personal && rsvp.existing.length > 0 ? 'done' : 'form'));
  const [fresh, setFresh] = useState(false);
  const doneRef = useRef<HTMLHeadingElement>(null);
  const focusDone = useRef(false);

  // The public link: has this browser replied before? Read after hydration, never on the server.
  const storedToken = useSyncExternalStore(
    noop,
    () => (personal || rsvp.preview ? null : tokens.get(rsvp.slug)),
    () => null,
  );
  const [token, setToken] = useState<string | null>(null);
  const responseToken = token ?? storedToken;
  const [lookupDone, setLookupDone] = useState(false);
  const checking = !personal && !!storedToken && !lookupDone && !token;

  useEffect(() => {
    if (personal || !storedToken) return;
    let cancelled = false;
    sendWithRetry(() => post<MyRsvp>('/api/rsvp/mine', { slug: rsvp.slug, token: storedToken })).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setReply({ name: res.data.guest?.name ?? null, responses: res.data.responses ?? [] });
        if ((res.data.responses ?? []).length > 0) setView('done');
      } else if (res.status === 404) {
        // The couple removed this reply, or the token is stale: start afresh.
        tokens.clear(rsvp.slug);
      }
      setLookupDone(true);
    });
    return () => {
      cancelled = true;
    };
  }, [personal, storedToken, rsvp.slug]);

  useEffect(() => {
    if (view === 'done' && focusDone.current) {
      focusDone.current = false;
      doneRef.current?.focus();
    }
  }, [view, reply]);

  function showDone(next: Reply) {
    focusDone.current = true;
    setReply(next);
    setFresh(true);
    setView('done');
  }

  const openEvents = useMemo(
    () => rsvp.events.filter((e) => !closed.includes(e.slug) && isEventOpen(e, now)),
    [rsvp.events, closed, now],
  );
  const closedEvents = rsvp.events.filter((e) => !openEvents.includes(e));
  const deadlines = openEvents.filter((e) => e.deadlineLabel);
  const headingId = `${id}-rsvp`;

  let lead: string;
  if (openEvents.length === 0) {
    lead = `Replies have closed. If your plans have changed, please let ${rsvp.coupleLine || 'the couple'} know directly.`;
  } else if (deadlines.length === 1 && openEvents.length === 1) {
    lead = `Please reply by ${deadlines[0].deadlineLabel}.`;
  } else if (personal) {
    lead = `${rsvp.coupleLine || 'The couple'} would love to know if you can come.`;
  } else {
    lead = `Let ${rsvp.coupleLine || 'the couple'} know if you can come.`;
  }

  return (
    <section className={styles.rsvp} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        {openEvents.length === 0 ? 'Replies' : personal ? 'Your reply' : 'Will you join us?'}
      </h2>
      <p className={styles.lead}>{lead}</p>

      {rsvp.preview ? (
        <p className={styles.note}>This is a preview. Guests can reply here once your site is published.</p>
      ) : null}

      {checking ? (
        <p className={styles.note} role="status">
          Finding your reply…
        </p>
      ) : view === 'done' && reply ? (
        <div className={styles.done}>
          <h3 ref={doneRef} tabIndex={-1} className={styles.doneTitle}>
            {fresh ? `Thank you${reply.name ? `, ${reply.name}` : ''}!` : `You’ve replied${reply.name ? `, ${reply.name}` : ''}`}
          </h3>
          {fresh ? <p className={styles.note}>{rsvp.coupleLine || 'The couple'} will see your reply.</p> : null}
          <ul className={styles.summary}>
            {replySummary(reply.responses, rsvp.events).map((line) => (
              <li key={line.slug}>
                <span className={styles.summaryEvent}>{line.title}</span> {line.answer}
                {line.gift ? <span className={styles.summaryGift}> · Gift: {line.gift}</span> : null}
              </li>
            ))}
          </ul>
          {openEvents.length > 0 ? (
            <button type="button" className="btn btn-secondary" onClick={() => setView('form')}>
              Change my reply
            </button>
          ) : (
            <p className={styles.note}>Replies have closed, so this can’t be changed online any more.</p>
          )}
        </div>
      ) : openEvents.length > 0 ? (
        <RsvpForm
          rsvp={rsvp}
          idBase={id}
          openEvents={openEvents}
          closedEvents={closedEvents}
          initial={initialRsvpValues(rsvp.events, { name: reply?.name ?? null, responses: reply?.responses ?? [] })}
          changing={!personal && !!responseToken}
          onClosed={(slugs) => setClosed((c) => [...new Set([...c, ...slugs])])}
          onSend={async (values, responses) => {
            if (personal) {
              if (!rsvp.token) return { ok: false, status: 404, error: { code: 'not_found', message: 'No token' } };
              const res = await sendWithRetry(() =>
                post<{ responses: PublicRsvpResponse[] }>('/api/rsvp/personal', buildPersonalRsvpBody(rsvp.token!, responses)),
              );
              if (res.ok) showDone({ name: rsvp.guestName, responses: res.data.responses ?? [] });
              return res;
            }
            // The same body both times, with the same token (if any), so a retry never makes a second reply.
            const body = buildPublicRsvpBody(values, responses, { slug: rsvp.slug, responseToken });
            const res = await sendWithRetry(() => post<PublicRsvpResult>('/api/rsvp', body));
            if (res.ok) {
              if (res.data.responseToken) {
                tokens.set(rsvp.slug, res.data.responseToken);
                setToken(res.data.responseToken);
              }
              showDone({ name: values.name.trim() || null, responses: res.data.responses ?? [] });
            }
            return res;
          }}
        />
      ) : closedEvents.length > 0 ? (
        <ul className={styles.closedList}>
          {closedEvents.map((e) => (
            <li key={e.slug}>
              {e.title}: replies closed{e.deadlineLabel ? ` on ${e.deadlineLabel}` : ''}.
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function RsvpForm({
  rsvp,
  idBase,
  openEvents,
  closedEvents,
  initial,
  changing,
  onClosed,
  onSend,
}: {
  rsvp: InvitationRsvpView;
  idBase: string;
  openEvents: InvitationRsvpView['events'];
  closedEvents: InvitationRsvpView['events'];
  initial: RsvpFormValues;
  changing: boolean;
  onClosed: (slugs: string[]) => void;
  onSend: (values: RsvpFormValues, responses: RsvpResponseInput[]) => Promise<RsvpSendResult<unknown>>;
}) {
  const personal = rsvp.kind === 'personal';
  const [values, setValues] = useState<RsvpFormValues>(initial);
  const [errors, setErrors] = useState<RsvpErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const slow = useSlowFlag(pending, RSVP_SLOW_MS);
  const summaryRef = useRef<HTMLDivElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  const gifts = giftOptions(rsvp.gifts);
  const max = rsvp.maxPartySize;
  const fid = (key: string) => `${idBase}-${key.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

  function set<K extends keyof RsvpFormValues>(key: K, value: RsvpFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    clearError(key === 'phone' || key === 'email' ? ['contact', key] : [key]);
  }

  function setAnswer(slug: string, patch: Partial<RsvpFormValues['answers'][string]>) {
    setValues((v) => ({ ...v, answers: { ...v.answers, [slug]: { ...v.answers[slug], ...patch } } }));
    clearError(['answers', `status:${slug}`, `size:${slug}`]);
  }

  function clearError(keys: string[]) {
    setErrors((e) => {
      if (!keys.some((k) => e[k])) return e;
      const next = { ...e };
      for (const k of keys) delete next[k];
      return next;
    });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending || rsvp.preview) return;
    setFailure(null);
    const result = checkRsvp(values, {
      kind: rsvp.kind,
      events: openEvents,
      maxPartySize: max,
      askGift: gifts.length > 0,
    });
    if (!result.ok) {
      setErrors(result.errors);
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    setErrors({});
    setPending(true);
    const res = await onSend(values, result.responses);
    setPending(false);
    if (res.ok) return;
    if (res.error.code === 'rsvp_closed') {
      const slugs = closedEventSlugs(res.error.details);
      onClosed(slugs.length > 0 ? slugs : openEvents.map((e) => e.slug));
    }
    setFailure(rsvpErrorMessage(res.error, res.status, personal ? 'personal' : 'send', rsvp.events));
    requestAnimationFrame(() => failureRef.current?.focus());
  }

  const order = errorOrder(errors, openEvents);
  const fieldFor = (key: string) => {
    if (key === 'contact') return fid('phone');
    if (key === 'answers') return fid(`status-${openEvents[0]?.slug ?? ''}-attending`);
    if (key.startsWith('status:')) return fid(`status-${key.slice(7)}-attending`);
    if (key.startsWith('size:')) return fid(`size-${key.slice(5)}`);
    return fid(key);
  };
  const invalid = (key: string) => (errors[key] ? { 'aria-invalid': true as const, 'aria-describedby': `${fid(key)}-error` } : {});
  const errorText = (key: string) =>
    errors[key] ? (
      <p className="field-error" id={`${fid(key)}-error`}>
        {errors[key]}
      </p>
    ) : null;

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-busy={pending}>
      {order.length > 0 ? (
        <div className={`alert alert-error ${styles.errors}`} role="alert" tabIndex={-1} ref={summaryRef}>
          <p>Please check {order.length === 1 ? 'this' : 'these'}:</p>
          <ul>
            {order.map((key) => (
              <li key={key}>
                <a
                  href={`#${fieldFor(key)}`}
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById(fieldFor(key))?.focus();
                  }}
                >
                  {errors[key]}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {personal ? (
        <p className={styles.replyingAs}>
          Replying for <strong>{rsvp.guestName}</strong>
          {max > 1 ? ` · up to ${max} guests` : ''}
        </p>
      ) : (
        <>
          <div className="field">
            <label className="label" htmlFor={fid('name')}>
              Your name
            </label>
            <input
              id={fid('name')}
              className="input"
              value={values.name}
              maxLength={RSVP_LIMITS.name}
              autoComplete="name"
              onChange={(e) => set('name', e.target.value)}
              {...invalid('name')}
            />
            {errorText('name')}
          </div>
          <fieldset className={styles.group} aria-describedby={`${fid('contact')}-hint`} {...(errors.contact ? { 'aria-invalid': true } : {})}>
            <legend className={styles.legend}>How can the couple reach you?</legend>
            <p className="hint" id={`${fid('contact')}-hint`}>
              {changing
                ? 'Please give one of them again to send your changes. Only the couple will see it.'
                : 'A phone number or an email is enough. Only the couple will see it.'}
            </p>
            <div className={styles.pair}>
              <div className="field">
                <label className="label" htmlFor={fid('phone')}>
                  Phone <span className="optional">(or email)</span>
                </label>
                <input
                  id={fid('phone')}
                  className="input"
                  type="tel"
                  inputMode="tel"
                  value={values.phone}
                  maxLength={RSVP_LIMITS.phone}
                  autoComplete="tel"
                  onChange={(e) => set('phone', e.target.value)}
                  {...invalid(errors.phone ? 'phone' : 'contact')}
                />
                {errorText('phone')}
              </div>
              <div className="field">
                <label className="label" htmlFor={fid('email')}>
                  Email <span className="optional">(or phone)</span>
                </label>
                <input
                  id={fid('email')}
                  className="input"
                  type="email"
                  inputMode="email"
                  value={values.email}
                  maxLength={RSVP_LIMITS.email}
                  autoComplete="email"
                  onChange={(e) => set('email', e.target.value)}
                  {...invalid(errors.email ? 'email' : 'contact')}
                />
                {errorText('email')}
              </div>
            </div>
            {errorText('contact')}
          </fieldset>
        </>
      )}

      {errors.answers ? (
        <p className="field-error" id={`${fid('answers')}-error`}>
          {errors.answers}
        </p>
      ) : null}

      {openEvents.map((event) => {
        const answer = values.answers[event.slug];
        const attending = answer.status === 'attending' || answer.status === 'maybe';
        return (
          <fieldset key={event.slug} className={styles.event} {...(errors[`status:${event.slug}`] ? { 'aria-invalid': true } : {})}>
            <legend className={styles.eventLegend}>
              <span className={styles.eventTitle}>{event.title}</span>
              <span className={styles.eventDate}>{event.dateLabel}</span>
            </legend>
            {event.deadlineLabel && openEvents.length > 1 ? <p className="hint">Please reply by {event.deadlineLabel}.</p> : null}
            <div className={styles.choices}>
              {RSVP_STATUSES.map((status) => (
                <label key={status} className={styles.choice}>
                  <input
                    id={fid(`status-${event.slug}-${status}`)}
                    type="radio"
                    name={`${idBase}-status-${event.slug}`}
                    value={status}
                    checked={answer.status === status}
                    onChange={() => setAnswer(event.slug, { status })}
                  />
                  <span>{STATUS_LABELS[status]}</span>
                </label>
              ))}
            </div>

            {attending && max > 1 ? (
              <div className="field">
                <label className="label" htmlFor={fid(`size-${event.slug}`)}>
                  How many of you{answer.status === 'maybe' ? ' might come' : ' are coming'}, including you?
                </label>
                <select
                  id={fid(`size-${event.slug}`)}
                  className={`select ${styles.count}`}
                  value={answer.partySize}
                  onChange={(e) => setAnswer(event.slug, { partySize: e.target.value })}
                  {...invalid(`size:${event.slug}`)}
                >
                  {Array.from({ length: max }, (_, i) => String(i + 1)).map((n) => (
                    <option key={n} value={n}>
                      {n === '1' ? '1 (just me)' : n}
                    </option>
                  ))}
                </select>
                {errorText(`size:${event.slug}`)}
              </div>
            ) : null}

            {answer.status && gifts.length > 0 ? (
              <fieldset className={styles.gift}>
                <legend className={styles.giftLegend}>Planning a gift?</legend>
                <div className={styles.choices}>
                  {gifts.map((gift) => (
                    <label key={gift} className={styles.choice}>
                      <input
                        type="radio"
                        name={`${idBase}-gift-${event.slug}`}
                        value={gift}
                        checked={answer.giftIntent === gift}
                        onChange={() => setAnswer(event.slug, { giftIntent: gift })}
                      />
                      <span>{GIFT_LABELS[gift]}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
          </fieldset>
        );
      })}

      {closedEvents.length > 0 ? (
        <ul className={styles.closedList}>
          {closedEvents.map((e) => (
            <li key={e.slug}>
              {e.title}: replies closed{e.deadlineLabel ? ` on ${e.deadlineLabel}` : ''}.
            </li>
          ))}
        </ul>
      ) : null}

      <div className="field">
        <label className="label" htmlFor={fid('dietary')}>
          Dietary needs <span className="optional">(optional)</span>
        </label>
        <input
          id={fid('dietary')}
          className="input"
          value={values.dietary}
          maxLength={RSVP_LIMITS.dietary}
          placeholder="Vegetarian, Jain, no nuts…"
          onChange={(e) => set('dietary', e.target.value)}
          {...invalid('dietary')}
        />
        {errorText('dietary')}
      </div>
      <div className="field">
        <label className="label" htmlFor={fid('message')}>
          A message for {rsvp.coupleLine || 'the couple'} <span className="optional">(optional)</span>
        </label>
        <textarea
          id={fid('message')}
          className="textarea"
          rows={3}
          value={values.message}
          maxLength={RSVP_LIMITS.message}
          onChange={(e) => set('message', e.target.value)}
          {...invalid('message')}
        />
        {errorText('message')}
      </div>

      {/* For bots only: people never see this field, and anything typed in it means the reply is ignored. */}
      {!personal ? (
        <div className={styles.trap} aria-hidden="true">
          <label htmlFor={fid('website')}>Website</label>
          <input
            id={fid('website')}
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={values.website}
            onChange={(e) => setValues((v) => ({ ...v, website: e.target.value }))}
          />
        </div>
      ) : null}

      {failure ? (
        <div className="alert alert-error" role="alert" tabIndex={-1} ref={failureRef}>
          {failure}
        </div>
      ) : null}

      <div className={styles.actions}>
        <button type="submit" className="btn btn-primary" disabled={pending || rsvp.preview}>
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          {pending ? (slow ? RSVP_SLOW_TEXT : 'Sending…') : 'Send my reply'}
        </button>
      </div>
      <p className="visually-hidden" aria-live="polite">
        {pending ? (slow ? RSVP_SLOW_TEXT : 'Sending your reply') : ''}
      </p>
    </form>
  );
}
