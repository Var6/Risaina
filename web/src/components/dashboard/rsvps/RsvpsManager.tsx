'use client';

import Link from 'next/link';
import { useId, useMemo, useRef, useState } from 'react';
import { createGuestLink } from '@/app/dashboard/guests-actions';
import { answeredGuestIds, deleteRsvp, getStats, listRsvps } from '@/app/dashboard/rsvps-actions';
import { timeAgo } from '@/lib/countdown';
import { answerLabel, GIFT_LABELS } from '@/lib/rsvp';
import {
  type DirectoryGuest,
  duplicateLabel,
  guestsWithoutReply,
  reminderText,
  STATUS_FILTERS,
  type StatusFilter,
  viaLabel,
} from '@/lib/rsvp-admin';
import { whatsappShareUrl } from '@/lib/share';
import type { Celebration, Rsvp, RsvpEventStats, RsvpListItem, RsvpPage } from '@/lib/types';
import { CopyButton } from '../CopyButton';
import { SLOW_TEXT, usePendingAction } from '../usePendingAction';
import { useNow } from '../../useNow';
import { RecordAnswerForm } from './RecordAnswerForm';
import styles from '@/app/dashboard/dashboard.module.css';

export interface RsvpEventSummary {
  id: string;
  slug: string;
  title: string;
  rsvpOpen: boolean;
  deadlineLabel: string | null;
}

const NO_REPLY_PAGE = 100;
const fmt = (n: number) => n.toLocaleString('en-IN');

type Editing = { kind: 'new' } | { kind: 'edit'; item: RsvpListItem } | null;

export function RsvpsManager({
  celebration,
  events,
  initialStats,
  initialPage,
  directory,
}: {
  celebration: Celebration;
  events: RsvpEventSummary[];
  initialStats: RsvpEventStats[];
  initialPage: RsvpPage;
  directory: DirectoryGuest[];
}) {
  const id = useId();
  const now = useNow();
  const [stats, setStats] = useState(initialStats);
  const [items, setItems] = useState<RsvpListItem[]>(initialPage.items);
  const [nextCursor, setNextCursor] = useState<string | null>(initialPage.nextCursor);
  const [eventId, setEventId] = useState('');
  const [status, setStatus] = useState<StatusFilter>('');
  const [listError, setListError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ key: string; message: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [noReply, setNoReply] = useState<DirectoryGuest[] | null>(null);
  const [noReplyShown, setNoReplyShown] = useState(NO_REPLY_PAGE);
  /** Links made on this page just now (the server shows a link only once). */
  const [fresh, setFresh] = useState<Record<string, string>>({});
  const [confirmLink, setConfirmLink] = useState<string | null>(null);
  const { pending, slow, run } = usePendingAction();
  const seq = useRef(0);

  const eventById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const nameById = useMemo(() => {
    const map = new Map(directory.map((g) => [g.id, g.name]));
    for (const item of items) map.set(item.guest.id, item.guest.name);
    return map;
  }, [directory, items]);
  const statsByEvent = new Map(stats.map((s) => [s.eventId, s]));
  const openEvents = events.filter((e) => e.rsvpOpen);
  const shownStats = events.filter((e) => e.rsvpOpen || (statsByEvent.get(e.id)?.responded ?? 0) > 0);
  const ago = (iso: string) => (now === null ? null : timeAgo(iso, now));

  async function load(next: { eventId: string; status: StatusFilter }) {
    const mine = ++seq.current;
    setLoading(true);
    setListError(null);
    if (next.status === 'none') {
      const res = await answeredGuestIds(celebration.id, next.eventId || null);
      if (mine !== seq.current) return;
      setLoading(false);
      if (!res.ok) {
        setListError(res.message);
        return;
      }
      setNoReply(guestsWithoutReply(directory, new Set(res.data), next.eventId || null));
      setNoReplyShown(NO_REPLY_PAGE);
      return;
    }
    const res = await listRsvps(celebration.id, { eventId: next.eventId || null, status: next.status });
    if (mine !== seq.current) return;
    setLoading(false);
    setNoReply(null);
    if (res.ok) {
      setItems(res.data.items);
      setNextCursor(res.data.nextCursor);
    } else {
      setListError(res.message);
    }
  }

  function changeFilter(next: { eventId?: string; status?: StatusFilter }) {
    const value = { eventId: next.eventId ?? eventId, status: next.status ?? status };
    setEventId(value.eventId);
    setStatus(value.status);
    setConfirmDelete(null);
    void load(value);
  }

  function loadMore() {
    if (!nextCursor) return;
    const mine = seq.current;
    run(async () => {
      const res = await listRsvps(celebration.id, { eventId: eventId || null, status, cursor: nextCursor });
      if (mine !== seq.current) return;
      if (res.ok) {
        setItems((list) => [...list, ...res.data.items.filter((n) => !list.some((o) => o.rsvp.id === n.rsvp.id))]);
        setNextCursor(res.data.nextCursor);
      } else {
        setListError(res.message);
      }
    });
  }

  async function refreshAll(message: string) {
    setNotice(message);
    const [statsRes] = await Promise.all([getStats(celebration.id), load({ eventId, status })]);
    if (statsRes.ok) setStats(statsRes.data);
  }

  function remove(item: RsvpListItem) {
    setRowError(null);
    run(async () => {
      const res = await deleteRsvp(celebration.id, item.rsvp.id);
      if (!res.ok) {
        setRowError({ key: item.rsvp.id, message: res.message });
        return;
      }
      setItems((list) => list.filter((x) => x.rsvp.id !== item.rsvp.id));
      setConfirmDelete(null);
      const title = eventById.get(item.rsvp.eventId)?.title;
      await refreshAll(`${item.guest.name}’s reply${title ? ` for the ${title}` : ''} was deleted.`);
    });
  }

  function makeLink(guest: DirectoryGuest) {
    setRowError(null);
    run(async () => {
      const res = await createGuestLink(celebration.id, guest.id);
      if (res.ok) {
        setFresh((f) => ({ ...f, [guest.id]: res.data.url }));
        setConfirmLink(null);
        setNotice(`A new personal link for ${guest.name} is ready. Send the reminder on WhatsApp.`);
      } else {
        setRowError({ key: guest.id, message: res.message });
      }
    });
  }

  const deadline = (eventId ? eventById.get(eventId)?.deadlineLabel : null) ?? (openEvents.length === 1 ? openEvents[0].deadlineLabel : null);

  return (
    <div className="stack">
      <p className="visually-hidden" aria-live="polite">
        {notice}
      </p>

      <section className="card stack-sm" aria-labelledby={`${id}-counts`}>
        <div className="row-between">
          <h2 id={`${id}-counts`} className="card-title">
            Replies so far
          </h2>
          <a className="btn btn-secondary btn-small" href={`/dashboard/${celebration.id}/rsvps/export.csv`}>
            Export CSV<span className="visually-hidden"> (downloads a spreadsheet of every reply)</span>
          </a>
        </div>
        {openEvents.length === 0 ? (
          <p className="hint">
            No event is taking replies online yet. To start, open an event on the{' '}
            <Link href={`/dashboard/${celebration.id}#events`}>Overview</Link> and turn on “Let guests reply online”.
          </p>
        ) : null}
        {shownStats.length > 0 ? (
          <ul className={`${styles.statGrid} ${styles.guests}`}>
            {shownStats.map((event) => {
              const s = statsByEvent.get(event.id);
              return (
                <li key={event.id} className={styles.stat}>
                  <h3 className={styles.statTitle}>{event.title}</h3>
                  <dl className={styles.statNumbers}>
                    <div>
                      <dt>attending (people)</dt>
                      <dd>{fmt(s?.attendingPeople ?? 0)}</dd>
                    </div>
                    <div>
                      <dt>maybe</dt>
                      <dd>{fmt(s?.maybe ?? 0)}</dd>
                    </div>
                    <div>
                      <dt>can’t make it</dt>
                      <dd>{fmt(s?.declined ?? 0)}</dd>
                    </div>
                    <div>
                      <dt>no reply yet</dt>
                      <dd>{fmt(s?.noReply ?? 0)}</dd>
                    </div>
                  </dl>
                  <p className={styles.guestMeta}>
                    {s
                      ? `${fmt(s.responded)} of ${fmt(s.invitedGuests)} invited ${s.invitedGuests === 1 ? 'guest has' : 'guests have'} replied · up to ${fmt(s.invitedPeople)} people invited`
                      : 'No replies yet'}
                    {!event.rsvpOpen ? ' · Not taking replies' : event.deadlineLabel ? ` · Reply by ${event.deadlineLabel}` : ''}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>

      <section className="card stack-sm" aria-labelledby={`${id}-list`}>
        <div className="row-between">
          <h2 id={`${id}-list`} className="card-title">
            Every reply
          </h2>
          {editing?.kind !== 'new' ? (
            <button type="button" className="btn btn-primary btn-small" onClick={() => setEditing({ kind: 'new' })} disabled={directory.length === 0}>
              Record an answer
            </button>
          ) : null}
        </div>
        {directory.length === 0 ? (
          <p className="hint">
            Replies from your public link appear here. To record answers you got by phone, first add guests in{' '}
            <Link href={`/dashboard/${celebration.id}/guests`}>Guests</Link>.
          </p>
        ) : null}

        {editing?.kind === 'new' ? (
          <div className={styles.guest}>
            <h3 className={styles.guestName}>Record an answer</h3>
            <p className="hint">For answers you got by phone, message or in person.</p>
            <RecordAnswerForm
              celebrationId={celebration.id}
              directory={directory}
              events={events}
              onCancel={() => setEditing(null)}
              onSaved={async (guestName) => {
                setEditing(null);
                await refreshAll(`${guestName}’s answer was saved.`);
              }}
            />
          </div>
        ) : null}

        <div className={styles.filters}>
          <div className="field">
            <label className="label" htmlFor={`${id}-event`}>
              Event
            </label>
            <select id={`${id}-event`} className="select" value={eventId} onChange={(e) => changeFilter({ eventId: e.target.value })}>
              <option value="">Every event</option>
              {events.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor={`${id}-status`}>
              Answer
            </label>
            <select
              id={`${id}-status`}
              className="select"
              value={status}
              onChange={(e) => changeFilter({ status: e.target.value as StatusFilter })}
            >
              {STATUS_FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="hint" role="status">
          {loading
            ? 'Loading…'
            : noReply
              ? `${fmt(noReply.length)} ${noReply.length === 1 ? 'guest hasn’t' : 'guests haven’t'} replied${eventId ? ` for the ${eventById.get(eventId)?.title ?? 'event'}` : ' yet'}`
              : `${fmt(items.length)}${nextCursor ? '+' : ''} ${items.length === 1 ? 'reply' : 'replies'}`}
        </p>

        {listError ? (
          <div className="alert alert-error" role="alert">
            {listError}
          </div>
        ) : null}

        {noReply ? (
          noReply.length === 0 ? (
            <p className="muted">Everyone on your guest list has replied{eventId ? ' for this event' : ''}. 🎉</p>
          ) : (
            <>
              {!celebration.personalLinks ? (
                <p className="hint">
                  To send reminders with each guest’s own link, turn on personal links in{' '}
                  <Link href={`/dashboard/${celebration.id}/guests`}>Guests</Link>.
                </p>
              ) : null}
              <ul className={styles.guests} aria-busy={pending || loading}>
                {noReply.slice(0, noReplyShown).map((guest) => {
                  const url = fresh[guest.id];
                  return (
                    <li key={guest.id} className={styles.guest}>
                      <div>
                        <h3 className={styles.guestName}>{guest.name}</h3>
                        <p className={styles.guestMeta}>
                          {[guest.household, guest.partySizeMax > 1 ? `Up to ${guest.partySizeMax} guests` : '1 guest', guest.phone]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      {rowError?.key === guest.id ? (
                        <div className="alert alert-error" role="alert">
                          {rowError.message}
                        </div>
                      ) : null}
                      {celebration.personalLinks ? (
                        url ? (
                          <div className={styles.guestActions}>
                            <a
                              className="btn btn-primary btn-small"
                              href={whatsappShareUrl(reminderText({ guestName: guest.name, names: celebration.partnerNames, url, deadlineLabel: deadline }))}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Remind on WhatsApp<span className="visually-hidden"> {guest.name} (opens in a new tab)</span>
                            </a>
                            <CopyButton text={url} />
                          </div>
                        ) : confirmLink === guest.id ? (
                          <div className={styles.guestActions}>
                            <span className="hint">The link {guest.name} already has will stop working. Make a new one?</span>
                            <button type="button" className="btn btn-primary btn-small" onClick={() => makeLink(guest)} disabled={pending}>
                              Make new link
                            </button>
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirmLink(null)}>
                              Keep the old one
                            </button>
                          </div>
                        ) : guest.hasLink ? (
                          <div className={styles.guestActions}>
                            <span className="hint">
                              For privacy a link is shown only once.{' '}
                              <Link href={`/dashboard/${celebration.id}/guests`}>Make a new link in Guests</Link> to send a
                              reminder, or here:
                            </span>
                            <button type="button" className="btn btn-secondary btn-small" onClick={() => setConfirmLink(guest.id)} disabled={pending}>
                              New link<span className="visually-hidden"> for {guest.name}</span>
                            </button>
                          </div>
                        ) : (
                          <div className={styles.guestActions}>
                            <span className="hint">No personal link yet.</span>
                            <button type="button" className="btn btn-secondary btn-small" onClick={() => makeLink(guest)} disabled={pending}>
                              Create link<span className="visually-hidden"> for {guest.name}</span>
                            </button>
                          </div>
                        )
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {noReply.length > noReplyShown ? (
                <div>
                  <button type="button" className="btn btn-secondary" onClick={() => setNoReplyShown((n) => n + NO_REPLY_PAGE)}>
                    Show more guests
                  </button>
                </div>
              ) : null}
            </>
          )
        ) : items.length === 0 && !loading ? (
          <p className="muted" style={{ textAlign: 'center', padding: '20px 8px' }}>
            {eventId || status ? 'No replies match these filters.' : 'No replies yet. They’ll appear here as guests answer.'}
          </p>
        ) : (
          <ul className={styles.guests} aria-busy={pending || loading}>
            {items.map((item) => (
              <ReplyRow
                key={item.rsvp.id}
                item={item}
                eventTitle={eventById.get(item.rsvp.eventId)?.title ?? 'An event'}
                duplicate={duplicateLabel(item, (gid) => nameById.get(gid))}
                ago={ago}
                editing={editing?.kind === 'edit' && editing.item.rsvp.id === item.rsvp.id}
                confirming={confirmDelete === item.rsvp.id}
                error={rowError?.key === item.rsvp.id ? rowError.message : null}
                pending={pending}
                onEdit={() => setEditing({ kind: 'edit', item })}
                onAskDelete={() => setConfirmDelete(item.rsvp.id)}
                onCancelDelete={() => setConfirmDelete(null)}
                onDelete={() => remove(item)}
                form={
                  editing?.kind === 'edit' && editing.item.rsvp.id === item.rsvp.id ? (
                    <RecordAnswerForm
                      celebrationId={celebration.id}
                      directory={directory}
                      events={events}
                      fixed={{ guest: item.guest, eventId: item.rsvp.eventId, rsvp: item.rsvp, partySizeMax: directory.find((g) => g.id === item.guest.id)?.partySizeMax }}
                      onCancel={() => setEditing(null)}
                      onSaved={async (guestName) => {
                        setEditing(null);
                        await refreshAll(`${guestName}’s answer was saved.`);
                      }}
                    />
                  ) : null
                }
              />
            ))}
          </ul>
        )}

        {!noReply && nextCursor ? (
          <div>
            <button type="button" className="btn btn-secondary" onClick={loadMore} disabled={pending || loading}>
              Show more replies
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

function ReplyRow({
  item,
  eventTitle,
  duplicate,
  ago,
  editing,
  confirming,
  error,
  pending,
  onEdit,
  onAskDelete,
  onCancelDelete,
  onDelete,
  form,
}: {
  item: RsvpListItem;
  eventTitle: string;
  duplicate: string | null;
  ago: (iso: string) => string | null;
  editing: boolean;
  confirming: boolean;
  error: string | null;
  pending: boolean;
  onEdit: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
  form: React.ReactNode;
}) {
  const { rsvp, guest } = item;
  const when = rsvp.updatedAt ?? rsvp.respondedAt;
  const gift = giftText(rsvp);
  return (
    <li className={styles.guest}>
      <div className="stack-sm" style={{ gap: 4 }}>
        <h3 className={styles.guestName}>
          {guest.name}
          {guest.household ? <span className={styles.guestMeta}> · {guest.household}</span> : null}
        </h3>
        {duplicate ? (
          <p style={{ margin: 0 }}>
            <span className={`badge ${styles.dupBadge}`}>{duplicate}</span>
          </p>
        ) : null}
        <p style={{ margin: 0 }}>
          {eventTitle}: <span className={styles.answer}>{answerLabel(rsvp)}</span>
          {gift ? ` · ${gift}` : ''}
        </p>
        {rsvp.dietary ? <p className={styles.guestMeta}>Dietary: {rsvp.dietary}</p> : null}
        {rsvp.message ? <blockquote className={styles.quote}>{rsvp.message}</blockquote> : null}
        <p className={styles.guestMeta}>
          {[guest.phone, guest.email, viaLabel(rsvp.via), when ? (ago(when) ?? '') : ''].filter(Boolean).join(' · ')}
        </p>
      </div>
      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}
      {editing ? (
        form
      ) : (
        <div className={styles.guestActions}>
          {confirming ? (
            <>
              <span className="hint">
                Delete {guest.name}’s reply for the {eventTitle}? They’ll show as “no reply” again.
              </span>
              <button type="button" className="btn btn-danger btn-small" onClick={onDelete} disabled={pending}>
                Delete reply
              </button>
              <button type="button" className="btn btn-ghost btn-small" onClick={onCancelDelete}>
                Keep it
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-ghost btn-small" onClick={onEdit} disabled={pending}>
                Change answer<span className="visually-hidden"> for {guest.name}, {eventTitle}</span>
              </button>
              <button type="button" className="btn btn-ghost btn-small" onClick={onAskDelete} disabled={pending}>
                Delete<span className="visually-hidden"> {guest.name}’s reply for {eventTitle}</span>
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function giftText(rsvp: Pick<Rsvp, 'giftIntent'>): string | null {
  if (!rsvp.giftIntent || rsvp.giftIntent === 'undecided') return null;
  if (rsvp.giftIntent === 'none') return 'No gift planned';
  return `Gift: ${GIFT_LABELS[rsvp.giftIntent]}`;
}
