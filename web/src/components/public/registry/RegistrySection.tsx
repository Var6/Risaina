'use client';

import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import { useSlowFlag } from '@/components/useSlowFlag';
import type { InvitationRegistryView } from '@/lib/invitation';
import { formatRupees } from '@/lib/money';
import {
  availabilityLabel,
  browserSessionStorage,
  buildReserveBody,
  checkReserve,
  createManageTokenStore,
  createPersonalStore,
  emptyReserveValues,
  initialListState,
  isFullyReserved,
  keepKeyAfter,
  listView,
  manageKey,
  maxReservable,
  mineByItem,
  newIdempotencyKey,
  normalizeMine,
  normalizePublicItems,
  parsePersonal,
  parseStoredReservations,
  personalKey,
  REGISTRY_LIMITS,
  registryErrorMessage,
  registryListReducer,
  remainingFrom,
  RESERVE_SLOW_TEXT,
  type ReserveErrors,
  type ReserveFormValues,
  reserveErrorOrder,
  reservationFrom,
  reservationLine,
  type StoredReservation,
} from '@/lib/registry';
import {
  browserStorage,
  createTokenStore,
  getJson,
  postJson,
  RSVP_LIMITS,
  RSVP_SLOW_MS,
  RSVP_TOKEN_PATTERN,
  type RsvpSendResult,
  sendWithRetry,
  tokenKey,
} from '@/lib/rsvp';
import type { PublicRegistryItem, PublicReservation, ReserveResult } from '@/lib/types';
import styles from './registry.module.css';
import { notifyStoredValues, useHydrated, useStoredValue } from './useStoredValue';

/**
 * The gift registry's live list (stage 6). A client component that templates place on the registry page; the
 * page around it stays ISR-cached, and the items load from the website's route handler on every visit, because
 * availability changes. Colours, fonts and corners come from the template's CSS variables (registry.module.css).
 *
 * Guests see only what is still needed (D6). Who reserved what is for the couple's dashboard alone.
 */

const manage = createManageTokenStore(browserStorage);
const personalStore = createPersonalStore(browserSessionStorage);
const responseTokens = createTokenStore(browserStorage);

type Who = Pick<ReserveFormValues, 'name' | 'phone' | 'email'>;
type Focus = { itemId: string; target: 'done' | 'button' } | null;

export function RegistrySection({ registry }: { registry: InvitationRegistryView }) {
  const id = useId();
  const slug = registry.slug;
  const hydrated = useHydrated();
  const [list, dispatch] = useReducer(registryListReducer, initialListState);
  const [mine, setMine] = useState<PublicReservation[]>([]);
  const [mineNonce, setMineNonce] = useState(0);
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [who, setWho] = useState<Who>({ name: '', phone: '', email: '' });
  const [announcement, setAnnouncement] = useState('');
  const [focus, setFocus] = useState<Focus>(null);
  const [itemMessages, setItemMessages] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<{ reservationId: string; message: string } | null>(null);

  // This browser's identity, read after hydration: the personal link's (this tab only), the RSVP's response
  // token (shared, so registry and RSVP are one guest) and the manage tokens of reservations made here.
  const personalRaw = useStoredValue(browserSessionStorage, registry.preview ? null : personalKey(slug));
  const responseToken = useStoredValue(browserStorage, registry.preview ? null : tokenKey(slug));
  const manageRaw = useStoredValue(browserStorage, registry.preview ? null : manageKey(slug));
  const personal = useMemo(() => parsePersonal(personalRaw), [personalRaw]);
  const stored = useMemo(() => parseStoredReservations(manageRaw), [manageRaw]);
  const validResponseToken = responseToken && RSVP_TOKEN_PATTERN.test(responseToken) ? responseToken : null;

  const announce = useCallback((text: string) => {
    // Clearing first makes screen readers repeat an identical message.
    setAnnouncement('');
    requestAnimationFrame(() => setAnnouncement(text));
  }, []);

  const fetchItems = useCallback(
    () => sendWithRetry(() => getJson<unknown>(`/api/registry/items?slug=${encodeURIComponent(slug)}`)),
    [slug],
  );

  const refreshItems = useCallback(async () => {
    dispatch({ type: 'load' });
    const res = await fetchItems();
    if (res.ok) dispatch({ type: 'loaded', items: normalizePublicItems(res.data) });
    else dispatch({ type: 'failed', message: registryErrorMessage(res.error, res.status, 'list') });
  }, [fetchItems]);

  useEffect(() => {
    if (registry.preview) return;
    let cancelled = false;
    fetchItems().then((res) => {
      if (cancelled) return;
      if (res.ok) dispatch({ type: 'loaded', items: normalizePublicItems(res.data) });
      else dispatch({ type: 'failed', message: registryErrorMessage(res.error, res.status, 'list') });
    });
    return () => {
      cancelled = true;
    };
  }, [fetchItems, registry.preview]);

  // "Your reservations": by the manage tokens kept here, and every reservation of the personal or RSVP guest.
  const mineKey = JSON.stringify([personal?.token ?? null, validResponseToken, stored.map((s) => s.token), mineNonce]);
  useEffect(() => {
    if (!hydrated || registry.preview) return;
    const [token, rt, manageTokens] = JSON.parse(mineKey) as [string | null, string | null, string[]];
    if (!token && !rt && manageTokens.length === 0) return;
    let cancelled = false;
    const asked = manageTokens.slice(-20);
    const body: Record<string, unknown> = { slug };
    if (asked.length > 0) body.manageTokens = asked;
    if (token) body.token = token;
    else if (rt) body.responseToken = rt;
    sendWithRetry(() => postJson<unknown>('/api/registry/mine', body)).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        const active = normalizeMine(res.data);
        setMine(active);
        manage.keepOnly(slug, active.map((r) => r.id), asked);
        notifyStoredValues();
      } else if (res.status === 404 && token) {
        // The personal link was replaced or removed: carry on as a guest of the public page.
        personalStore.clear(slug);
        notifyStoredValues();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hydrated, mineKey, slug, registry.preview]);

  const heldByItem = useMemo(() => mineByItem(mine), [mine]);
  const tokenFor = useCallback((reservationId: string) => stored.find((s) => s.reservationId === reservationId) ?? null, [stored]);

  function onReserved(item: PublicRegistryItem, data: ReserveResult, values: ReserveFormValues) {
    const reservation = reservationFrom(data) ?? null;
    if (reservation && data.manageToken) {
      manage.add(slug, {
        token: data.manageToken,
        reservationId: reservation.id,
        itemId: reservation.itemId,
        itemName: reservation.itemName || item.name,
        quantity: reservation.quantity,
      });
    }
    if (data.responseToken) responseTokens.set(slug, data.responseToken);
    notifyStoredValues();
    if (!personal) setWho({ name: values.name.trim(), phone: values.phone.trim(), email: values.email.trim() });
    if (reservation) setMine((m) => [...m.filter((r) => r.id !== reservation.id), { ...reservation, status: 'active' }]);
    setItemMessages((m) => ({ ...m, [item.id]: '' }));
    setOpenItem(null);
    setFocus({ itemId: item.id, target: 'done' });
    const n = reservation?.quantity ?? 1;
    announce(`Reserved for you: ${n > 1 ? `${n} × ` : ''}${item.name}. Thank you!`);
    setMineNonce((x) => x + 1);
    void refreshItems();
  }

  /** Someone else got there first. With none left, the form closes and the card says so. */
  function onStale(item: PublicRegistryItem, message: string, left: number | null) {
    setItemMessages((m) => ({ ...m, [item.id]: message }));
    if (left === 0) {
      setOpenItem(null);
      setFocus({ itemId: item.id, target: 'button' });
    }
    announce(message);
    void refreshItems();
  }

  async function cancel(reservation: PublicReservation, entry: StoredReservation) {
    setCancelling(reservation.id);
    setCancelError(null);
    const res = await sendWithRetry(() => postJson<unknown>('/api/registry/cancel', { manageToken: entry.token }));
    setCancelling(null);
    setConfirming(null);
    const gone = res.ok || res.status === 404 || res.status === 409;
    if (gone) {
      manage.remove(slug, entry.token);
      notifyStoredValues();
      setMine((m) => m.filter((r) => r.id !== reservation.id));
      setFocus({ itemId: reservation.itemId, target: 'button' });
      void refreshItems();
    }
    if (res.ok) {
      announce(`Your reservation of ${reservationLine(reservation)} is cancelled. It’s back on the list for others.`);
      return;
    }
    const message = registryErrorMessage(res.error, res.status, 'cancel');
    if (gone) announce(message);
    else setCancelError({ reservationId: reservation.id, message });
  }

  function forgetPersonal() {
    personalStore.clear(slug);
    notifyStoredValues();
    setMine([]);
    announce('You’re now reserving as a guest of the public page.');
  }

  const view = listView(list);
  const loadingSlow = useSlowFlag(view === 'loading', RSVP_SLOW_MS);
  const headingId = `${id}-registry`;
  const couple = registry.coupleLine || 'the couple';

  return (
    <section className={styles.registry} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        Gift registry
      </h2>
      <p className={styles.lead}>
        A few things {couple} would love. Reserve one so nothing arrives twice: others will only see that it’s taken,
        never who took it.
      </p>

      <p className="visually-hidden" aria-live="polite" role="status">
        {announcement}
      </p>

      {personal ? (
        <p className={styles.as}>
          Reserving as <strong>{personal.name || 'you'}</strong>.{' '}
          <button type="button" className={styles.linkButton} onClick={forgetPersonal}>
            Not {personal.name || 'you'}?
          </button>
        </p>
      ) : null}

      {mine.length > 0 ? (
        <section className={styles.mine} aria-labelledby={`${id}-mine`}>
          <h3 id={`${id}-mine`} className={styles.mineTitle}>
            Your reservations
          </h3>
          <ul className={styles.mineList}>
            {mine.map((r) => {
              const entry = tokenFor(r.id);
              return (
                <li key={r.id} className={styles.mineItem}>
                  <span>{reservationLine(r)}</span>
                  {entry ? (
                    <CancelControl
                      reservation={r}
                      confirming={confirming === r.id}
                      busy={cancelling === r.id}
                      error={cancelError?.reservationId === r.id ? cancelError.message : null}
                      onAsk={() => {
                        setCancelError(null);
                        setConfirming(r.id);
                      }}
                      onKeep={() => setConfirming(null)}
                      onConfirm={() => cancel(r, entry)}
                    />
                  ) : (
                    <span className={styles.muted}>
                      Made on another device or browser, so it can’t be cancelled here. Ask {couple} to cancel it.
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {view === 'loading' ? (
        <p className={styles.note} role="status">
          {loadingSlow ? 'Loading the gift list… the first visit can take up to a minute.' : 'Loading the gift list…'}
        </p>
      ) : view === 'error' ? (
        <div className={styles.problem} role="alert">
          <p>{list.error}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void refreshItems()}>
            Try again
          </button>
        </div>
      ) : view === 'empty' ? (
        <p className={styles.note}>{`${couple[0].toUpperCase()}${couple.slice(1)}`} haven’t added any gifts yet. Please check back soon.</p>
      ) : (
        <>
          {list.error ? (
            <div className={styles.problem} role="alert">
              <p>{list.error} The list below may be out of date.</p>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => void refreshItems()}>
                Try again
              </button>
            </div>
          ) : null}
          <ul className={styles.items} aria-busy={list.refreshing}>
            {list.items.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                idBase={id}
                open={openItem === item.id}
                mine={mine.filter((r) => r.itemId === item.id)}
                held={heldByItem[item.id] ?? 0}
                message={itemMessages[item.id] || null}
                focus={focus?.itemId === item.id ? focus.target : null}
                onFocused={() => setFocus(null)}
                onOpen={() => {
                  setOpenItem(item.id);
                  setItemMessages((m) => ({ ...m, [item.id]: '' }));
                }}
                onClose={() => {
                  setOpenItem(null);
                  setFocus({ itemId: item.id, target: 'button' });
                }}
                form={
                  openItem === item.id ? (
                    <ReserveForm
                      item={item}
                      idBase={`${id}-${item.id}`}
                      maxQuantity={maxReservable(item.remaining, heldByItem[item.id] ?? 0)}
                      couple={couple}
                      personal={personal ? personal.token : null}
                      responseToken={validResponseToken}
                      slug={slug}
                      who={who}
                      onReserved={(data, values) => onReserved(item, data, values)}
                      onStale={(message, left) => onStale(item, message, left)}
                      onPersonalGone={() => {
                        personalStore.clear(slug);
                        notifyStoredValues();
                      }}
                      onCancel={() => {
                        setOpenItem(null);
                        setFocus({ itemId: item.id, target: 'button' });
                      }}
                    />
                  ) : null
                }
                cancelControl={(r) => {
                  const entry = tokenFor(r.id);
                  return entry ? (
                    <CancelControl
                      reservation={r}
                      confirming={confirming === `card:${r.id}`}
                      busy={cancelling === r.id}
                      error={cancelError?.reservationId === r.id ? cancelError.message : null}
                      onAsk={() => {
                        setCancelError(null);
                        setConfirming(`card:${r.id}`);
                      }}
                      onKeep={() => setConfirming(null)}
                      onConfirm={() => cancel(r, entry)}
                    />
                  ) : null;
                }}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function ItemCard({
  item,
  idBase,
  open,
  mine,
  held,
  message,
  focus,
  onFocused,
  onOpen,
  onClose,
  form,
  cancelControl,
}: {
  item: PublicRegistryItem;
  idBase: string;
  open: boolean;
  mine: PublicReservation[];
  held: number;
  message: string | null;
  focus: 'done' | 'button' | null;
  onFocused: () => void;
  onOpen: () => void;
  onClose: () => void;
  form: React.ReactNode;
  cancelControl: (r: PublicReservation) => React.ReactNode;
}) {
  const [broken, setBroken] = useState(false);
  const doneRef = useRef<HTMLParagraphElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const full = isFullyReserved(item);
  const canReserve = !full && maxReservable(item.remaining, held) > 0;
  const formId = `${idBase}-form-${item.id}`;
  const titleId = `${idBase}-title-${item.id}`;

  useEffect(() => {
    if (!focus) return;
    const target = focus === 'done' ? doneRef.current : (buttonRef.current ?? headingRef.current);
    target?.focus();
    onFocused();
  }, [focus, onFocused]);

  return (
    <li className={`${styles.item} ${open ? styles.itemOpen : ''}`} aria-labelledby={titleId}>
      <div className={styles.media}>
        {item.imageUrl && !broken ? (
          // An external picture the couple linked: never downloaded or proxied by Risaina, so a plain <img>
          // with no referrer (next/image would fetch it through our server).
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className={styles.image}
            src={item.imageUrl}
            alt={item.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
          />
        ) : (
          <div className={styles.noImage} aria-hidden="true">
            <span>🎁</span>
          </div>
        )}
      </div>
      <div className={styles.body}>
        <h3 id={titleId} ref={headingRef} tabIndex={-1} className={styles.itemName}>
          {item.name}
        </h3>
        {item.pricePaise !== null ? (
          <p className={styles.price}>
            <span className="visually-hidden">Price: </span>
            {formatRupees(item.pricePaise)}
          </p>
        ) : null}
        {item.description ? <p className={styles.description}>{item.description}</p> : null}
        <p className={`${styles.availability} ${full ? styles.taken : ''}`}>{availabilityLabel(item)}</p>

        {mine.length > 0 ? (
          <div className={styles.yours}>
            <p ref={doneRef} tabIndex={-1} className={styles.yoursTitle}>
              Reserved for you{held > 1 ? ` (${held})` : ''}
            </p>
            {mine.map((r) => (
              <div key={r.id}>{cancelControl(r)}</div>
            ))}
          </div>
        ) : null}

        {message ? (
          <p className={styles.stale} role="alert">
            {message}
          </p>
        ) : null}

        <div className={styles.actions}>
          {item.productUrl ? (
            <a className={styles.shop} href={item.productUrl} target="_blank" rel="noopener noreferrer nofollow">
              View in shop<span className="visually-hidden">: {item.name} (opens in a new tab)</span> ↗
            </a>
          ) : null}
          {canReserve && !open ? (
            <button
              ref={buttonRef}
              type="button"
              className="btn btn-primary"
              aria-expanded={false}
              aria-controls={formId}
              onClick={onOpen}
            >
              {mine.length > 0 ? 'Reserve more' : 'I’ll get this'}
              <span className="visually-hidden">: {item.name}</span>
            </button>
          ) : null}
          {open ? (
            <button type="button" className="btn btn-ghost" aria-expanded={true} aria-controls={formId} onClick={onClose}>
              Never mind
            </button>
          ) : null}
        </div>
        {open ? <div id={formId}>{form}</div> : null}
      </div>
    </li>
  );
}

function CancelControl({
  reservation,
  confirming,
  busy,
  error,
  onAsk,
  onKeep,
  onConfirm,
}: {
  reservation: PublicReservation;
  confirming: boolean;
  busy: boolean;
  error: string | null;
  onAsk: () => void;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);
  const line = reservationLine(reservation);
  return (
    <div className={styles.cancel}>
      {confirming ? (
        <div className={styles.confirm} role="group" aria-label={`Cancel your reservation of ${line}?`}>
          <p className={styles.confirmText}>Cancel your reservation of {line}? It goes back on the list for others.</p>
          <div className={styles.confirmButtons}>
            <button ref={confirmRef} type="button" className="btn btn-danger btn-small" onClick={onConfirm} disabled={busy}>
              {busy ? <span className="spinner" aria-hidden="true" /> : null}
              {busy ? 'Cancelling…' : 'Yes, cancel it'}
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={onKeep} disabled={busy}>
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={styles.linkButton} onClick={onAsk}>
          Cancel my reservation<span className="visually-hidden">: {line}</span>
        </button>
      )}
      {error ? (
        <p className={styles.stale} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ReserveForm({
  item,
  idBase,
  maxQuantity,
  couple,
  personal,
  responseToken,
  slug,
  who,
  onReserved,
  onStale,
  onPersonalGone,
  onCancel,
}: {
  item: PublicRegistryItem;
  idBase: string;
  maxQuantity: number;
  couple: string;
  /** The personal link's token, when the guest came from it. */
  personal: string | null;
  responseToken: string | null;
  slug: string;
  who: Who;
  onReserved: (data: ReserveResult, values: ReserveFormValues) => void;
  onStale: (message: string, left: number | null) => void;
  onPersonalGone: () => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<ReserveFormValues>(() => emptyReserveValues(who));
  const [errors, setErrors] = useState<ReserveErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // One key per attempt to reserve, kept for the single retry (and after a failure where the hold may exist).
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey());
  const slow = useSlowFlag(pending, RSVP_SLOW_MS);
  const formRef = useRef<HTMLFormElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  const fid = (key: string) => `${idBase}-${key}`;
  const max = Math.min(maxQuantity, REGISTRY_LIMITS.perGuestPerItem);
  const quantity = Math.min(Number(values.quantity) || 1, Math.max(1, max));

  useEffect(() => {
    // Focus the first thing to fill in.
    formRef.current?.querySelector<HTMLElement>('select, input:not([tabindex="-1"]), textarea')?.focus();
  }, []);

  function set<K extends keyof ReserveFormValues>(key: K, value: ReserveFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    const keys: string[] = key === 'phone' || key === 'email' ? ['contact', key] : [key];
    setErrors((e) => {
      if (!keys.some((k) => e[k])) return e;
      const next = { ...e };
      for (const k of keys) delete next[k];
      return next;
    });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    setFailure(null);
    const checked = checkReserve({ ...values, quantity: String(quantity) }, { personal: !!personal, maxQuantity: max });
    if (!checked.ok) {
      setErrors(checked.errors);
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    setErrors({});
    setPending(true);
    // Built once: the retry sends this very body, with the same idempotencyKey, so it never reserves twice.
    const body = buildReserveBody(values, checked.quantity, {
      slug,
      itemId: item.id,
      idempotencyKey,
      personalToken: personal,
      responseToken,
    });
    const res: RsvpSendResult<ReserveResult> = await sendWithRetry(() => postJson<ReserveResult>('/api/registry/reserve', body));
    setPending(false);
    if (!keepKeyAfter(res)) setIdempotencyKey(newIdempotencyKey());
    if (res.ok) {
      onReserved(res.data, values);
      return;
    }
    const message = registryErrorMessage(res.error, res.status, 'reserve', { personal: !!personal });
    if (res.error.code === 'not_enough_left') {
      const left = remainingFrom(res.error.details);
      if (left !== null && left > 0 && quantity > left) setValues((v) => ({ ...v, quantity: String(Math.min(left, REGISTRY_LIMITS.perGuestPerItem)) }));
      onStale(message, left);
      if (left === 0) return;
    }
    if (res.error.code === 'not_found' && personal) onPersonalGone();
    setFailure(message);
    requestAnimationFrame(() => failureRef.current?.focus());
  }

  const order = reserveErrorOrder(errors);
  const fieldFor = (key: string) => (key === 'contact' ? fid('phone') : fid(key));
  const invalid = (key: string) => (errors[key] ? { 'aria-invalid': true as const, 'aria-describedby': `${fid(key)}-error` } : {});
  const errorText = (key: string) =>
    errors[key] ? (
      <p className="field-error" id={`${fid(key)}-error`}>
        {errors[key]}
      </p>
    ) : null;

  return (
    <form
      ref={formRef}
      className={styles.form}
      onSubmit={submit}
      noValidate
      aria-busy={pending}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !pending) onCancel();
      }}
    >
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Reserve {item.name}</legend>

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

        {max > 1 ? (
          <div className="field">
            <label className="label" htmlFor={fid('quantity')}>
              How many will you get?
            </label>
            <select
              id={fid('quantity')}
              className={`select ${styles.count}`}
              value={String(quantity)}
              onChange={(e) => set('quantity', e.target.value)}
              {...invalid('quantity')}
            >
              {Array.from({ length: max }, (_, i) => String(i + 1)).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            {errorText('quantity')}
          </div>
        ) : null}

        {personal ? null : (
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
            <fieldset className={styles.group} aria-describedby={`${fid('contact')}-hint`}>
              <legend className={styles.groupLegend}>How can {couple} reach you?</legend>
              <p className="hint" id={`${fid('contact')}-hint`}>
                A phone number or an email is enough. Only {couple} will see it.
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

        <div className="field">
          <label className="label" htmlFor={fid('note')}>
            A note for {couple} <span className="optional">(optional)</span>
          </label>
          <textarea
            id={fid('note')}
            className="textarea"
            rows={2}
            value={values.note}
            maxLength={REGISTRY_LIMITS.note}
            onChange={(e) => set('note', e.target.value)}
            {...invalid('note')}
          />
          {errorText('note')}
        </div>

        {/* For bots only: people never see this field, and anything typed in it means the request is ignored. */}
        {personal ? null : (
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
        )}

        {failure ? (
          <div className="alert alert-error" role="alert" tabIndex={-1} ref={failureRef}>
            {failure}
          </div>
        ) : null}

        <div className={styles.formActions}>
          <button type="submit" className="btn btn-primary" disabled={pending || max < 1}>
            {pending ? <span className="spinner" aria-hidden="true" /> : null}
            {pending ? (slow ? RESERVE_SLOW_TEXT : 'Reserving…') : quantity > 1 ? `Reserve ${quantity}` : 'Reserve it'}
          </button>
        </div>
        <p className="visually-hidden" aria-live="polite">
          {pending ? (slow ? RESERVE_SLOW_TEXT : 'Reserving') : ''}
        </p>
      </fieldset>
    </form>
  );
}
