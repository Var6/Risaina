'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { updateCelebration } from '@/app/dashboard/actions';
import {
  createGuest,
  createGuestLink,
  deleteGuest,
  listGuests,
  removeGuestLink,
  updateGuest,
} from '@/app/dashboard/guests-actions';
import { timeAgo } from '@/lib/countdown';
import {
  emptyGuestValues,
  type GuestBody,
  guestEventsLabel,
  guestPatchFrom,
  guestValues,
  linkStatus,
  sortGuests,
} from '@/lib/guests';
import { guestShareText, whatsappShareUrl } from '@/lib/share';
import type { Celebration, Guest, GuestPage } from '@/lib/types';
import { CopyButton } from '../CopyButton';
import { SLOW_TEXT, usePendingAction } from '../usePendingAction';
import { useNow } from '../../useNow';
import { GuestForm } from './GuestForm';
import { GuestImport } from './GuestImport';
import styles from '@/app/dashboard/dashboard.module.css';

type Confirming = { guestId: string; kind: 'rotate' | 'unlink' | 'delete' } | null;

export function GuestsManager({
  celebration,
  events,
  initialPage,
}: {
  celebration: Celebration;
  events: Array<{ id: string; title: string }>;
  initialPage: GuestPage;
}) {
  const id = useId();
  const now = useNow();
  const [guests, setGuests] = useState<Guest[]>(initialPage.items);
  const [nextCursor, setNextCursor] = useState<string | null>(initialPage.nextCursor);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflictBase, setConflictBase] = useState<Guest | null>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [rowError, setRowError] = useState<{ guestId: string; message: string } | null>(null);
  /** Links made in this browser just now: the server never shows a token again. */
  const [fresh, setFresh] = useState<Record<string, string>>({});
  const [personalLinks, setPersonalLinks] = useState(celebration.personalLinks);
  const [status, setStatus] = useState<string | null>(null);
  const { pending, slow, run } = usePendingAction();
  const searchSeq = useRef(0);
  const firstSearch = useRef(true);

  const published = celebration.status === 'published';

  // Search on the server (name or household, any case) a moment after typing stops.
  useEffect(() => {
    if (firstSearch.current) {
      firstSearch.current = false;
      return;
    }
    const seq = ++searchSeq.current;
    const timer = setTimeout(async () => {
      setSearching(true);
      const res = await listGuests(celebration.id, { q: query });
      if (seq !== searchSeq.current) return;
      setSearching(false);
      if (res.ok) {
        setGuests(res.data.items);
        setNextCursor(res.data.nextCursor);
        setListError(null);
      } else {
        setListError(res.message);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query, celebration.id]);

  function loadMore() {
    if (!nextCursor) return;
    const seq = searchSeq.current;
    run(async () => {
      const res = await listGuests(celebration.id, { q: query, cursor: nextCursor });
      if (seq !== searchSeq.current) return;
      if (res.ok) {
        setGuests((g) => [...g, ...res.data.items.filter((n) => !g.some((o) => o.id === n.id))]);
        setNextCursor(res.data.nextCursor);
        setListError(null);
      } else {
        setListError(res.message);
      }
    });
  }

  /** After an import: the first page again, with the current search. */
  async function reloadList() {
    const seq = ++searchSeq.current;
    const res = await listGuests(celebration.id, { q: query });
    if (seq !== searchSeq.current) return;
    if (res.ok) {
      setGuests(res.data.items);
      setNextCursor(res.data.nextCursor);
      setListError(null);
    } else {
      setListError(res.message);
    }
  }

  function togglePersonalLinks(on: boolean) {
    const previous = personalLinks;
    setPersonalLinks(on);
    setStatus(null);
    run(async () => {
      // Only this one field: no expectedVersion, so a partner's other edits never block it.
      const res = await updateCelebration(celebration.id, { personalLinks: on });
      if (res.ok) {
        setPersonalLinks(res.data.personalLinks);
        setStatus(on ? 'Personal links are on.' : 'Personal links are off. Existing links are paused.');
      } else {
        setPersonalLinks(previous);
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

  function startEdit(guest: Guest) {
    setEditing(guest.id);
    setFormError(null);
    setConflictBase(null);
    setConfirming(null);
  }

  function replaceGuest(updated: Guest) {
    setGuests((g) => sortGuests(g.map((x) => (x.id === updated.id ? updated : x))));
  }

  function submitNew(body: GuestBody) {
    setFormError(null);
    run(async () => {
      const res = await createGuest(celebration.id, body);
      if (res.ok) {
        setGuests((g) => sortGuests([...g, res.data]));
        setEditing(null);
        setStatus(`${res.data.name} was added.`);
      } else {
        setFormError(res.message);
      }
    });
  }

  function submitEdit(guest: Guest, body: GuestBody) {
    setFormError(null);
    const base = conflictBase ?? guest;
    const patch = guestPatchFrom(body, base);
    if (Object.keys(patch).length === 0) {
      setEditing(null);
      return;
    }
    run(async () => {
      const res = await updateGuest(celebration.id, guest.id, patch, base.version);
      if (res.ok) {
        replaceGuest(res.data);
        setEditing(null);
        setConflictBase(null);
        setStatus(`${res.data.name} was saved.`);
        return;
      }
      if (res.code === 'version_conflict' && res.latest) {
        replaceGuest(res.latest);
        setConflictBase(res.latest);
      }
      if (res.code === 'not_found') {
        setGuests((g) => g.filter((x) => x.id !== guest.id));
        setEditing(null);
        setStatus(res.message);
        return;
      }
      setFormError(res.message);
    });
  }

  function remove(guest: Guest) {
    setRowError(null);
    run(async () => {
      const res = await deleteGuest(celebration.id, guest.id);
      if (res.ok) {
        setGuests((g) => g.filter((x) => x.id !== guest.id));
        setConfirming(null);
        setStatus(`${guest.name} was deleted.`);
      } else {
        setRowError({ guestId: guest.id, message: res.message });
      }
    });
  }

  function makeLink(guest: Guest) {
    setRowError(null);
    run(async () => {
      const res = await createGuestLink(celebration.id, guest.id);
      if (res.ok) {
        setFresh((f) => ({ ...f, [guest.id]: res.data.url }));
        replaceGuest({ ...guest, hasLink: true, linkCreatedAt: new Date().toISOString(), openedAt: null, lastOpenedAt: null, openCount: 0 });
        setConfirming(null);
        setStatus(`A personal link for ${guest.name} is ready. Copy it or send it on WhatsApp.`);
      } else {
        if (res.code === 'not_found') setGuests((g) => g.filter((x) => x.id !== guest.id));
        setRowError({ guestId: guest.id, message: res.message });
      }
    });
  }

  function unlink(guest: Guest) {
    setRowError(null);
    run(async () => {
      const res = await removeGuestLink(celebration.id, guest.id);
      if (res.ok) {
        setFresh((f) => {
          const next = { ...f };
          delete next[guest.id];
          return next;
        });
        replaceGuest({ ...guest, hasLink: false, linkCreatedAt: null });
        setConfirming(null);
        setStatus(`${guest.name}’s personal link was removed. It no longer works.`);
      } else {
        setRowError({ guestId: guest.id, message: res.message });
      }
    });
  }

  const ago = (iso: string) => (now === null ? null : timeAgo(iso, now));

  return (
    <div className="stack">
      <p className="visually-hidden" aria-live="polite">
        {status}
      </p>

      <section className="card stack-sm" aria-labelledby={`${id}-links`}>
        <h2 id={`${id}-links`} className="card-title">
          Personal invitation links
        </h2>
        <label className="check">
          <input type="checkbox" checked={personalLinks} disabled={pending} onChange={(e) => togglePersonalLinks(e.target.checked)} />
          <span className="check-text">
            <strong>Give guests their own link</strong>
            <span className="hint">
              Each guest or family gets a private link that greets them by name and shows only their events. You can
              see when they open it. Your public link always works too.
            </span>
          </span>
        </label>
        <p className="hint">
          {personalLinks
            ? published
              ? 'Links are on: any link you send opens for your guest.'
              : 'Links are on, but your site is a draft. Links you make now start working when you publish.'
            : 'When this is off, you can’t make new links, and links you’ve already sent stop working until you turn it back on.'}
        </p>
      </section>

      <section className="card stack-sm" aria-labelledby={`${id}-list`}>
        <div className="row-between">
          <h2 id={`${id}-list`} className="card-title">
            Guest list
          </h2>
          {editing !== 'new' ? (
            <button type="button" className="btn btn-primary btn-small" onClick={startAdd}>
              Add a guest
            </button>
          ) : null}
        </div>

        <div>
          <GuestImport celebrationId={celebration.id} onImported={reloadList} />
        </div>

        {editing === 'new' ? (
          <div className={styles.guest}>
            <h3 className={styles.guestName}>New guest</h3>
            <GuestForm
              initial={emptyGuestValues()}
              events={events}
              submitLabel="Add guest"
              pending={pending}
              error={formError}
              onSubmit={submitNew}
              onCancel={() => setEditing(null)}
            />
          </div>
        ) : null}

        <div className={styles.guestTools}>
          <div className={`field ${styles.guestSearch}`}>
            <label className="label" htmlFor={`${id}-search`}>
              Search by name or family
            </label>
            <input
              id={`${id}-search`}
              className="input"
              type="search"
              value={query}
              maxLength={120}
              autoComplete="off"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <p className="hint" role="status">
            {searching ? 'Searching…' : `${guests.length}${nextCursor ? '+' : ''} ${guests.length === 1 ? 'guest' : 'guests'}${query.trim() ? ' found' : ''}`}
          </p>
        </div>

        {listError ? (
          <div className="alert alert-error" role="alert">
            {listError}
          </div>
        ) : null}

        {guests.length === 0 && !searching ? (
          <div className="stack-sm" style={{ textAlign: 'center', padding: '20px 8px' }}>
            <p className="muted">
              {query.trim()
                ? 'No guests match that search.'
                : 'No guests yet. Add the people you’re inviting, or import them from a spreadsheet, to give each of them a personal link.'}
            </p>
          </div>
        ) : (
          <ul className={styles.guests} aria-busy={pending || searching}>
            {guests.map((guest) => {
              const url = fresh[guest.id];
              const isConfirming = confirming?.guestId === guest.id ? confirming.kind : null;
              return (
                <li key={guest.id} className={styles.guest}>
                  {editing === guest.id ? (
                    <>
                      <h3 className={styles.guestName}>Edit {guest.name}</h3>
                      <GuestForm
                        initial={guestValues(conflictBase ?? guest)}
                        events={events}
                        submitLabel="Save guest"
                        pending={pending}
                        error={formError}
                        onSubmit={(body) => submitEdit(guest, body)}
                        onCancel={() => {
                          setEditing(null);
                          setConflictBase(null);
                        }}
                      />
                    </>
                  ) : (
                    <>
                      <div>
                        <h3 className={styles.guestName}>{guest.name}</h3>
                        <p className={styles.guestMeta}>
                          {[
                            guest.household,
                            guest.partySizeMax > 1 ? `Up to ${guest.partySizeMax} guests` : '1 guest',
                            events.length > 1 ? guestEventsLabel(guest.eventIds, events) : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {guest.phone || guest.email ? (
                          <p className={styles.guestMeta}>{[guest.phone, guest.email].filter(Boolean).join(' · ')}</p>
                        ) : null}
                        <p className={styles.guestMeta}>
                          {linkStatus(guest, { freshUrl: Boolean(url), personalLinks }, ago)}
                          {guest.hasLink && !url && personalLinks ? ' · New link to copy it again' : ''}
                        </p>
                      </div>

                      {url && personalLinks ? (
                        <div className={styles.freshLink}>
                          <p className="hint">Copy it now: for privacy, it is shown only once.</p>
                          <p className={styles.freshUrl}>{url}</p>
                          <div className={styles.guestActions}>
                            <CopyButton text={url} />
                            <a
                              className="btn btn-secondary btn-small"
                              href={whatsappShareUrl(guestShareText({ guestName: guest.name, names: celebration.partnerNames, url }))}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              WhatsApp<span className="visually-hidden"> {guest.name} (opens in a new tab)</span>
                            </a>
                          </div>
                        </div>
                      ) : null}

                      {rowError?.guestId === guest.id ? (
                        <div className="alert alert-error" role="alert">
                          {rowError.message}
                        </div>
                      ) : null}

                      <div className={styles.guestActions}>
                        {isConfirming === 'rotate' ? (
                          <>
                            <span className="hint">The old link will stop working. Make a new one?</span>
                            <button type="button" className="btn btn-primary btn-small" onClick={() => makeLink(guest)} disabled={pending}>
                              Make new link
                            </button>
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirming(null)}>
                              Keep the old one
                            </button>
                          </>
                        ) : isConfirming === 'unlink' ? (
                          <>
                            <span className="hint">Remove the link? It will stop working.</span>
                            <button type="button" className="btn btn-danger btn-small" onClick={() => unlink(guest)} disabled={pending}>
                              Remove link
                            </button>
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirming(null)}>
                              Keep it
                            </button>
                          </>
                        ) : isConfirming === 'delete' ? (
                          <>
                            <span className="hint">
                              Delete {guest.name}?{guest.hasLink ? ' Their personal link will stop working.' : ''}
                            </span>
                            <button type="button" className="btn btn-danger btn-small" onClick={() => remove(guest)} disabled={pending}>
                              Delete
                            </button>
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirming(null)}>
                              Keep
                            </button>
                          </>
                        ) : (
                          <>
                            {personalLinks ? (
                              guest.hasLink ? (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-small"
                                  onClick={() => setConfirming({ guestId: guest.id, kind: 'rotate' })}
                                  disabled={pending}
                                >
                                  New link<span className="visually-hidden"> for {guest.name}</span>
                                </button>
                              ) : (
                                <button type="button" className="btn btn-primary btn-small" onClick={() => makeLink(guest)} disabled={pending}>
                                  Create link<span className="visually-hidden"> for {guest.name}</span>
                                </button>
                              )
                            ) : null}
                            {guest.hasLink ? (
                              <button
                                type="button"
                                className="btn btn-ghost btn-small"
                                onClick={() => setConfirming({ guestId: guest.id, kind: 'unlink' })}
                                disabled={pending}
                              >
                                Remove link<span className="visually-hidden"> for {guest.name}</span>
                              </button>
                            ) : null}
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => startEdit(guest)} disabled={pending}>
                              Edit<span className="visually-hidden"> {guest.name}</span>
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-small"
                              onClick={() => setConfirming({ guestId: guest.id, kind: 'delete' })}
                              disabled={pending}
                            >
                              Delete<span className="visually-hidden"> {guest.name}</span>
                            </button>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {nextCursor ? (
          <div>
            <button type="button" className="btn btn-secondary" onClick={loadMore} disabled={pending || searching}>
              Show more guests
            </button>
          </div>
        ) : null}
        {slow ? (
          <p className="hint" role="status">
            {SLOW_TEXT}
          </p>
        ) : null}
      </section>
    </div>
  );
}
