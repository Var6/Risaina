'use client';

import { useId, useRef, useState } from 'react';
import { updateCelebration } from '@/app/dashboard/actions';
import {
  createItem,
  deleteItem,
  listItems,
  listReservations,
  reorderItems,
  setReservationStatus,
  updateItem,
} from '@/app/dashboard/registry-actions';
import { formatRupees } from '@/lib/money';
import { REGISTRY_LIMITS, registryPath } from '@/lib/registry';
import {
  applyOrder,
  applyReservationChange,
  emptyItemValues,
  guestLines,
  type ItemBody,
  itemPatchFrom,
  itemProgress,
  isItemFull,
  itemValues,
  moveId,
  RESERVATION_STATUS_LABELS,
  sortItems,
  summarize,
} from '@/lib/registry-admin';
import { formatShortDate } from '@/lib/time';
import type { Celebration, RegistryItem, RegistrySummary, ReservationListItem } from '@/lib/types';
import { dropImageClear, type OwnerMedia, pictureSrc, picturesByOwner } from '@/lib/media-admin';
import { CopyButton } from '../CopyButton';
import type { PictureSlot } from '../photos/PictureUpload';
import { SLOW_TEXT, usePendingAction } from '../usePendingAction';
import { ItemForm } from './ItemForm';
import styles from '@/app/dashboard/dashboard.module.css';

type Confirming = { itemId: string; kind: 'delete' | 'force'; count: number | null } | null;

interface ReservationsState {
  loading: boolean;
  items: ReservationListItem[];
  nextCursor: string | null;
  error: string | null;
}

const fmt = (n: number) => n.toLocaleString('en-IN');

/** Dashboard → Registry (stage 6): the switch, the totals, the gifts and who reserved them. */
export function RegistryManager({
  celebration,
  initialItems,
  initialSummary,
  siteUrl,
  initialPictures = null,
}: {
  celebration: Celebration;
  initialItems: RegistryItem[];
  initialSummary: RegistrySummary | null;
  siteUrl: string;
  /** Stage 10: the gifts' uploaded pictures; null on a server without uploads (the upload button stays hidden). */
  initialPictures?: OwnerMedia[] | null;
}) {
  const id = useId();
  const [items, setItems] = useState<RegistryItem[]>(() => sortItems(initialItems));
  const [pictures, setPictures] = useState<Record<string, OwnerMedia>>(() => picturesByOwner(initialPictures ?? []));

  function pictureSlot(itemId: string | null): PictureSlot | undefined {
    if (initialPictures === null) return undefined;
    return {
      celebrationId: celebration.id,
      slug: celebration.slug,
      album: 'registry',
      ownerRef: itemId,
      current: itemId ? (pictures[itemId] ?? null) : null,
      onChange: (media) => {
        if (!itemId) return;
        setPictures((all) => {
          const next = { ...all };
          if (media) next[itemId] = media;
          else delete next[itemId];
          return next;
        });
        // The upload replaced the item's link on the server (and may have moved its version on): take the fresh copy,
        // so the open form's Save doesn't clash with it. The form ignores a change to the link alone.
        void listItems(celebration.id).then((res) => {
          const fresh = res.ok ? res.data.find((x) => x.id === itemId) : undefined;
          if (fresh) setItems((list) => list.map((x) => (x.id === itemId ? fresh : x)));
        });
      },
    };
  }
  const [changed, setChanged] = useState(false);
  const [physical, setPhysical] = useState(celebration.gifts.physical);
  const [status, setStatus] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflictBase, setConflictBase] = useState<RegistryItem | null>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [rowError, setRowError] = useState<{ itemId: string; message: string } | null>(null);
  const [open, setOpen] = useState<Record<string, ReservationsState>>({});
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const { pending, slow, run } = usePendingAction();
  const moveRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const published = celebration.status === 'published';
  const summary = !changed && initialSummary ? initialSummary : summarize(items);
  const stillNeeded = Math.max(0, summary.totalRequired - summary.totalReserved);
  const publicUrl = `${siteUrl.replace(/\/+$/, '')}${registryPath(celebration.slug)}`;

  function updateItems(next: (items: RegistryItem[]) => RegistryItem[]) {
    setItems((list) => next(list));
    setChanged(true);
  }

  function replaceItem(updated: RegistryItem) {
    updateItems((list) => list.map((x) => (x.id === updated.id ? updated : x)));
  }

  function togglePhysical(on: boolean) {
    const previous = physical;
    setPhysical(on);
    setStatus(null);
    run(async () => {
      // Only this one field: no expectedVersion, so a partner's other edits never block it.
      const res = await updateCelebration(celebration.id, { gifts: { physical: on } });
      if (res.ok) {
        setPhysical(res.data.gifts.physical);
        setStatus(on ? 'The gift registry is on.' : 'The gift registry is off. Guests can’t see it; your list is kept.');
      } else {
        setPhysical(previous);
        setStatus(res.message);
      }
    });
  }

  function startAdd() {
    setEditing('new');
    setFormError(null);
    setConflictBase(null);
    setConfirming(null);
  }

  function startEdit(item: RegistryItem) {
    setEditing(item.id);
    setFormError(null);
    setConflictBase(null);
    setConfirming(null);
  }

  function submitNew(body: ItemBody) {
    setFormError(null);
    run(async () => {
      const res = await createItem(celebration.id, body);
      if (res.ok) {
        updateItems((list) => [...list, res.data]);
        setEditing(null);
        setStatus(`${res.data.name} was added to your registry.`);
      } else {
        setFormError(res.message);
      }
    });
  }

  function submitEdit(item: RegistryItem, body: ItemBody) {
    setFormError(null);
    const base = conflictBase ?? item;
    const patch = dropImageClear(itemPatchFrom(body, base), !!pictures[item.id]);
    if (Object.keys(patch).length === 0) {
      setEditing(null);
      return;
    }
    run(async () => {
      const res = await updateItem(celebration.id, item.id, patch, base.version);
      if (res.ok) {
        replaceItem(res.data);
        // A new picture link replaces an uploaded picture (the API deletes it).
        if (res.data.imageUrl && pictures[item.id]) {
          setPictures((all) => {
            const next = { ...all };
            delete next[item.id];
            return next;
          });
        }
        setEditing(null);
        setConflictBase(null);
        setStatus(`${res.data.name} was saved.`);
        return;
      }
      if (res.code === 'version_conflict' && res.latest) {
        replaceItem(res.latest);
        setConflictBase(res.latest);
      }
      if (res.code === 'not_found') {
        updateItems((list) => list.filter((x) => x.id !== item.id));
        setEditing(null);
        setStatus(res.message);
        return;
      }
      setFormError(res.message);
    });
  }

  function toggleHidden(item: RegistryItem) {
    setRowError(null);
    const next = item.status === 'hidden' ? 'available' : 'hidden';
    run(async () => {
      const res = await updateItem(celebration.id, item.id, { status: next }, item.version);
      if (res.ok) {
        replaceItem(res.data);
        setStatus(next === 'hidden' ? `${item.name} is hidden from guests.` : `${item.name} shows to guests again.`);
        return;
      }
      if (res.code === 'version_conflict' && res.latest) replaceItem(res.latest);
      if (res.code === 'not_found') updateItems((list) => list.filter((x) => x.id !== item.id));
      setRowError({
        itemId: item.id,
        message:
          res.code === 'version_conflict'
            ? 'Your partner (or another tab) changed this gift just now. We’ve loaded the latest; please try again.'
            : res.message,
      });
    });
  }

  function remove(item: RegistryItem, force: boolean) {
    setRowError(null);
    run(async () => {
      const res = await deleteItem(celebration.id, item.id, force);
      if (res.ok) {
        updateItems((list) => list.filter((x) => x.id !== item.id));
        setConfirming(null);
        setStatus(force ? `${item.name} was deleted and its reservations were cancelled.` : `${item.name} was deleted.`);
        return;
      }
      if (res.code === 'has_reservations' && !force) {
        // Ask again, now saying what happens to the guests' reservations.
        setConfirming({ itemId: item.id, kind: 'force', count: res.count ?? null });
        return;
      }
      setRowError({ itemId: item.id, message: res.message });
    });
  }

  function move(item: RegistryItem, direction: -1 | 1) {
    const before = items;
    const ids = moveId(
      before.map((x) => x.id),
      item.id,
      direction,
    );
    // Ignored (not disabled) while saving, so the focused arrow keeps focus for the next press.
    if (!ids || pending) return;
    setRowError(null);
    const next = applyOrder(before, ids);
    updateItems(() => next);
    const place = ids.indexOf(item.id) + 1;
    setStatus(`${item.name} moved ${direction < 0 ? 'up' : 'down'}: ${place} of ${ids.length}.`);
    // At the top or bottom the pressed button turns off: keep focus on the other one.
    requestAnimationFrame(() => {
      const pressed = moveRefs.current[`${item.id}:${direction}`];
      if (pressed?.disabled) moveRefs.current[`${item.id}:${-direction}`]?.focus();
    });
    run(async () => {
      const res = await reorderItems(celebration.id, ids);
      if (!res.ok) {
        updateItems(() => before);
        setRowError({ itemId: item.id, message: res.message });
      } else if (res.data) {
        updateItems(() => sortItems(res.data!));
      }
    });
  }

  function toggleReservations(item: RegistryItem) {
    if (open[item.id]) {
      setOpen((o) => {
        const next = { ...o };
        delete next[item.id];
        return next;
      });
      return;
    }
    setOpen((o) => ({ ...o, [item.id]: { loading: true, items: [], nextCursor: null, error: null } }));
    void loadReservations(item.id, null);
  }

  async function loadReservations(itemId: string, cursor: string | null) {
    const res = await listReservations(celebration.id, { itemId, cursor });
    setOpen((o) => {
      const current = o[itemId];
      if (!current) return o;
      if (!res.ok) return { ...o, [itemId]: { ...current, loading: false, error: res.message } };
      const merged = cursor ? [...current.items, ...res.data.items.filter((n) => !current.items.some((x) => x.reservation.id === n.reservation.id))] : res.data.items;
      return { ...o, [itemId]: { loading: false, items: merged, nextCursor: res.data.nextCursor, error: null } };
    });
  }

  function changeReservation(item: RegistryItem, entry: ReservationListItem, next: 'delivered' | 'cancelled') {
    setRowError(null);
    run(async () => {
      const res = await setReservationStatus(celebration.id, entry.reservation.id, next);
      if (!res.ok) {
        setRowError({ itemId: item.id, message: res.message });
        void loadReservations(item.id, null);
        return;
      }
      updateItems((list) => list.map((x) => (x.id === item.id ? applyReservationChange(x, entry.reservation, next) : x)));
      setOpen((o) => {
        const current = o[item.id];
        if (!current) return o;
        return {
          ...o,
          [item.id]: {
            ...current,
            items: current.items.map((x) =>
              x.reservation.id === entry.reservation.id
                ? { ...x, reservation: { ...x.reservation, ...(res.data ?? {}), status: next } }
                : x,
            ),
          },
        };
      });
      setConfirmCancel(null);
      const who = entry.guest?.name ?? 'The guest';
      setStatus(
        next === 'delivered'
          ? `Marked delivered: ${item.name} from ${who}.`
          : `${who}’s reservation of ${item.name} was cancelled. It’s back on the list for others.`,
      );
    });
  }

  return (
    <div className="stack">
      <p className="visually-hidden" aria-live="polite">
        {status}
      </p>

      <section className="card stack-sm" aria-labelledby={`${id}-switch`}>
        <h2 id={`${id}-switch`} className="card-title">
          Gift registry
        </h2>
        <label className="check">
          <input type="checkbox" checked={physical} disabled={pending} onChange={(e) => togglePhysical(e.target.checked)} />
          <span className="check-text">
            <strong>Show a gift registry to guests</strong>
            <span className="hint">
              List the gifts you’d love. A guest taps “I’ll get this” to reserve one, so nothing arrives twice. Other
              guests only see that it’s taken, never who took it; you see every reservation here. Guests buy the
              gift themselves: Risaina never handles money.
            </span>
          </span>
        </label>
        <p className="hint">
          {physical
            ? published
              ? 'On: your invitation shows a “Gift registry” link.'
              : 'On, but your site is a draft. Guests see the registry once you publish.'
            : 'Off: guests don’t see the registry. Your list and any reservations are kept.'}
        </p>
        {physical && published ? (
          <div className={styles.guestActions}>
            <span className={styles.freshUrl}>{publicUrl}</span>
            <CopyButton text={publicUrl} />
          </div>
        ) : null}
      </section>

      <section className="card stack-sm" aria-labelledby={`${id}-summary`}>
        <h2 id={`${id}-summary`} className="card-title">
          At a glance
        </h2>
        <dl className={styles.statNumbers} style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(130px, 100%), 1fr))' }}>
          <div>
            <dt>{summary.items === 1 ? 'gift on the list' : 'gifts on the list'}</dt>
            <dd>{fmt(summary.items)}</dd>
          </div>
          <div>
            <dt>reserved</dt>
            <dd>{fmt(summary.totalReserved)}</dd>
          </div>
          <div>
            <dt>still needed</dt>
            <dd>{fmt(stillNeeded)}</dd>
          </div>
          <div>
            <dt>delivered</dt>
            <dd>{fmt(summary.totalDelivered)}</dd>
          </div>
          <div>
            <dt>{summary.fullyReserved === 1 ? 'gift fully reserved' : 'gifts fully reserved'}</dt>
            <dd>{fmt(summary.fullyReserved ?? summarize(items).fullyReserved ?? 0)}</dd>
          </div>
        </dl>
      </section>

      <section className="card stack-sm" aria-labelledby={`${id}-list`}>
        <div className="row-between">
          <h2 id={`${id}-list`} className="card-title">
            Your gifts
          </h2>
          {editing !== 'new' && items.length < REGISTRY_LIMITS.items ? (
            <button type="button" className="btn btn-primary btn-small" onClick={startAdd}>
              Add a gift
            </button>
          ) : null}
        </div>

        {editing === 'new' ? (
          <div className={styles.guest}>
            <h3 className={styles.guestName}>New gift</h3>
            <ItemForm
              initial={emptyItemValues()}
              submitLabel="Add gift"
              pending={pending}
              error={formError}
              onSubmit={submitNew}
              onCancel={() => setEditing(null)}
              picture={pictureSlot(null)}
            />
          </div>
        ) : null}

        {items.length === 0 && editing !== 'new' ? (
          <p className="muted" style={{ textAlign: 'center', padding: '20px 8px', margin: 0 }}>
            No gifts yet. Add the things you’d love, with a picture and a shop link if you have them.
          </p>
        ) : (
          <ul className={styles.guests} aria-busy={pending}>
            {items.map((item, index) => {
              const isConfirming = confirming?.itemId === item.id ? confirming : null;
              const reservations = open[item.id];
              const full = isItemFull(item);
              return (
                <li key={item.id} className={styles.guest}>
                  {editing === item.id ? (
                    <>
                      <h3 className={styles.guestName}>Edit {item.name}</h3>
                      <ItemForm
                        initial={itemValues(conflictBase ?? item)}
                        reserved={(conflictBase ?? item).quantityReserved}
                        submitLabel="Save gift"
                        pending={pending}
                        error={formError}
                        onSubmit={(body) => submitEdit(item, body)}
                        onCancel={() => {
                          setEditing(null);
                          setConflictBase(null);
                        }}
                        picture={pictureSlot(item.id)}
                      />
                    </>
                  ) : (
                    <>
                      <div className={styles.regItem}>
                        {pictureSrc(item.imageUrl, pictures[item.id]) ? (
                          // The couple's external picture link, or their upload's signed link: a plain <img>, no referrer.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img className={styles.regThumb} src={pictureSrc(item.imageUrl, pictures[item.id])!} alt="" loading="lazy" referrerPolicy="no-referrer" />
                        ) : (
                          <div className={styles.regThumbEmpty} aria-hidden="true">
                            🎁
                          </div>
                        )}
                        <div className={styles.regBody}>
                          <div className={styles.regTitleRow}>
                            <h3 className={styles.guestName}>{item.name}</h3>
                            {item.status === 'hidden' ? <span className={`badge ${styles.hiddenBadge}`}>Hidden</span> : null}
                            {full ? <span className={`badge ${styles.fullBadge}`}>Fully reserved</span> : null}
                          </div>
                          <p className={styles.guestMeta}>
                            {[item.pricePaise !== null ? formatRupees(item.pricePaise) : null, itemProgress(item)]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          {item.productUrl ? (
                            <p className={styles.guestMeta}>
                              <a href={item.productUrl} target="_blank" rel="noopener noreferrer nofollow">
                                Shop link<span className="visually-hidden"> for {item.name} (opens in a new tab)</span> ↗
                              </a>
                            </p>
                          ) : null}
                        </div>
                      </div>

                      {rowError?.itemId === item.id ? (
                        <div className="alert alert-error" role="alert">
                          {rowError.message}
                        </div>
                      ) : null}

                      <div className={styles.guestActions}>
                        {isConfirming?.kind === 'delete' ? (
                          <>
                            <span className="hint">Delete {item.name}?</span>
                            <button type="button" className="btn btn-danger btn-small" onClick={() => remove(item, false)} disabled={pending}>
                              Delete
                            </button>
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirming(null)}>
                              Keep
                            </button>
                          </>
                        ) : isConfirming?.kind === 'force' ? (
                          <div className="alert alert-warning" role="alert">
                            <p>
                              {isConfirming.count === 1
                                ? 'A guest has reserved this gift.'
                                : isConfirming.count
                                  ? `${isConfirming.count} guests have reserved this gift.`
                                  : 'Guests have reserved this gift.'}{' '}
                              Deleting it also cancels their reservations. Risaina doesn’t tell them, so you may want to
                              let them know yourself. To keep it but stop new reservations, hide it instead.
                            </p>
                            <div className={styles.guestActions}>
                              <button type="button" className="btn btn-danger btn-small" onClick={() => remove(item, true)} disabled={pending}>
                                Delete and cancel reservations
                              </button>
                              <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirming(null)}>
                                Keep the gift
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <button
                              ref={(el) => {
                                moveRefs.current[`${item.id}:-1`] = el;
                              }}
                              type="button"
                              className="btn btn-ghost btn-small"
                              onClick={() => move(item, -1)}
                              disabled={index === 0}
                              aria-label={`Move ${item.name} up`}
                            >
                              ↑
                            </button>
                            <button
                              ref={(el) => {
                                moveRefs.current[`${item.id}:1`] = el;
                              }}
                              type="button"
                              className="btn btn-ghost btn-small"
                              onClick={() => move(item, 1)}
                              disabled={index === items.length - 1}
                              aria-label={`Move ${item.name} down`}
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-small"
                              aria-expanded={!!reservations}
                              aria-controls={`${id}-res-${item.id}`}
                              onClick={() => toggleReservations(item)}
                            >
                              {reservations ? 'Hide reservations' : 'Reservations'}
                              <span className="visually-hidden"> for {item.name}</span>
                            </button>
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => startEdit(item)} disabled={pending}>
                              Edit<span className="visually-hidden"> {item.name}</span>
                            </button>
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => toggleHidden(item)} disabled={pending}>
                              {item.status === 'hidden' ? 'Show to guests' : 'Hide'}
                              <span className="visually-hidden"> {item.name}</span>
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-small"
                              onClick={() => setConfirming({ itemId: item.id, kind: 'delete', count: null })}
                              disabled={pending}
                            >
                              Delete<span className="visually-hidden"> {item.name}</span>
                            </button>
                          </>
                        )}
                      </div>

                      {reservations ? (
                        <div id={`${id}-res-${item.id}`} className="stack-sm">
                          {reservations.loading && reservations.items.length === 0 ? (
                            <p className="hint" role="status">
                              Loading reservations…
                            </p>
                          ) : reservations.error ? (
                            <div className="alert alert-error" role="alert">
                              <p>{reservations.error}</p>
                              <p>
                                <button type="button" className="btn btn-secondary btn-small" onClick={() => void loadReservations(item.id, null)}>
                                  Try again
                                </button>
                              </p>
                            </div>
                          ) : reservations.items.length === 0 ? (
                            <p className="hint">No one has reserved this yet.</p>
                          ) : (
                            <ul className={styles.reservations}>
                              {reservations.items.map((entry) => {
                                const r = entry.reservation;
                                const { name, contact } = guestLines(entry.guest);
                                const asking = confirmCancel === r.id;
                                return (
                                  <li key={r.id} className={styles.reservation}>
                                    <p>
                                      <strong>{name}</strong> · {r.quantity > 1 ? `${r.quantity} of them` : '1'} ·{' '}
                                      <span className={r.status === 'active' ? styles.answer : 'muted'}>{RESERVATION_STATUS_LABELS[r.status]}</span>
                                    </p>
                                    {contact ? <p className={styles.guestMeta}>{contact}</p> : null}
                                    <p className={styles.guestMeta}>
                                      {[
                                        r.createdAt ? `Reserved ${formatShortDate(r.createdAt, celebration.timeZone)}` : null,
                                        r.via === 'personal' ? 'from their personal link' : 'from the public page',
                                        r.status === 'cancelled' && r.cancelledBy ? (r.cancelledBy === 'couple' ? 'cancelled by you' : 'cancelled by the guest') : null,
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </p>
                                    {r.note ? <p className={styles.quote}>{r.note}</p> : null}
                                    {r.status === 'active' ? (
                                      <div className={styles.guestActions}>
                                        {asking ? (
                                          <>
                                            <span className="hint">
                                              Cancel {entry.guest?.name ?? 'this guest'}’s reservation? The gift goes back on the list. Risaina doesn’t tell them.
                                            </span>
                                            <button
                                              type="button"
                                              className="btn btn-danger btn-small"
                                              onClick={() => changeReservation(item, entry, 'cancelled')}
                                              disabled={pending}
                                            >
                                              Yes, cancel it
                                            </button>
                                            <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirmCancel(null)}>
                                              Keep it
                                            </button>
                                          </>
                                        ) : (
                                          <>
                                            <button
                                              type="button"
                                              className="btn btn-secondary btn-small"
                                              onClick={() => changeReservation(item, entry, 'delivered')}
                                              disabled={pending}
                                            >
                                              Mark delivered<span className="visually-hidden">: {name}</span>
                                            </button>
                                            <button
                                              type="button"
                                              className="btn btn-ghost btn-small"
                                              onClick={() => setConfirmCancel(r.id)}
                                              disabled={pending}
                                            >
                                              Cancel reservation<span className="visually-hidden">: {name}</span>
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    ) : null}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                          {reservations.nextCursor ? (
                            <div>
                              <button
                                type="button"
                                className="btn btn-secondary btn-small"
                                disabled={reservations.loading}
                                onClick={() => {
                                  setOpen((o) => ({ ...o, [item.id]: { ...reservations, loading: true } }));
                                  void loadReservations(item.id, reservations.nextCursor);
                                }}
                              >
                                Show more reservations
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {slow ? (
          <p className="hint" role="status">
            {SLOW_TEXT}
          </p>
        ) : null}
      </section>
    </div>
  );
}
