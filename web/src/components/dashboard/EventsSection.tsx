'use client';

import Link from 'next/link';
import { useState } from 'react';
import { deleteEvent, reorderEvents } from '@/app/dashboard/actions';
import { kindEmoji, LIMITS } from '@/lib/events';
import { formatShortDate, formatTimeRange } from '@/lib/time';
import type { Celebration, CelebrationEvent } from '@/lib/types';
import { usePendingAction } from './usePendingAction';
import styles from '@/app/dashboard/dashboard.module.css';

export function EventsSection({ celebration, events, notice }: { celebration: Celebration; events: CelebrationEvent[]; notice?: string | null }) {
  const [order, setOrder] = useState<CelebrationEvent[]>(events);
  const [seen, setSeen] = useState(events);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(notice ?? null);
  const { pending, run } = usePendingAction();

  if (events !== seen) {
    setSeen(events);
    setOrder(events);
  }

  const tz = celebration.timeZone;
  const full = order.length >= LIMITS.eventsPerCelebration;

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= order.length) return;
    const next = [...order];
    [next[index], next[target]] = [next[target], next[index]];
    const previous = order;
    setOrder(next);
    setError(null);
    setStatus(`${next[target].title} moved ${delta < 0 ? 'up' : 'down'}.`);
    run(async () => {
      const res = await reorderEvents(
        celebration.id,
        celebration.slug,
        next.map((e) => e.id),
      );
      if (!res.ok) {
        setOrder(previous);
        setStatus(null);
        setError(res.message);
      }
    });
  }

  function remove(event: CelebrationEvent) {
    setError(null);
    run(async () => {
      const res = await deleteEvent(celebration.id, event.id, celebration.slug);
      if (res.ok) {
        setOrder((o) => o.filter((e) => e.id !== event.id));
        setConfirming(null);
        setStatus(`${event.title} was deleted.`);
      } else {
        setError(res.message);
      }
    });
  }

  return (
    <section className="card stack-sm" id="events" aria-labelledby="events-title">
      <div className="row-between">
        <h2 id="events-title" className="card-title">
          Events
        </h2>
        {full ? (
          <span className="hint">You&apos;ve added the most events a site can have (30).</span>
        ) : (
          <Link className="btn btn-primary btn-small" href={`/dashboard/${celebration.id}/events/new`}>
            Add event
          </Link>
        )}
      </div>

      <p className="visually-hidden" aria-live="polite">
        {status}
      </p>
      {status && notice === status ? (
        <div className="alert alert-success" role="status">
          {status}
        </div>
      ) : null}
      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}

      {order.length === 0 ? (
        <div className="stack-sm" style={{ textAlign: 'center', padding: '20px 8px' }}>
          <p style={{ fontSize: '2rem', margin: 0 }} aria-hidden="true">
            🌼 💍 🥂
          </p>
          <p className="muted">
            No events yet. Add the Haldi, the Sangeet, the Wedding, or anything you&apos;re celebrating. You need at
            least one to publish.
          </p>
          <div>
            <Link className="btn btn-primary" href={`/dashboard/${celebration.id}/events/new`}>
              Add your first event
            </Link>
          </div>
        </div>
      ) : (
        <ol className={styles.events} aria-busy={pending}>
          {order.map((event, index) => (
            <li key={event.id} className={styles.event}>
              <span className={styles.eventEmoji} aria-hidden="true">
                {kindEmoji(event.kind)}
              </span>
              <div>
                <h3 className={styles.eventTitle}>{event.title}</h3>
                <p className={styles.eventMeta}>
                  {formatShortDate(event.startsAt, tz)} · {formatTimeRange(event.startsAt, event.endsAt, tz)}
                </p>
                {event.venue.name ? <p className={styles.eventMeta}>{event.venue.name}</p> : null}
              </div>
              <div className={styles.eventActions}>
                {confirming === event.id ? (
                  <>
                    <span className="hint" style={{ alignSelf: 'center' }}>
                      Delete this event?
                    </span>
                    <button type="button" className="btn btn-danger btn-small" onClick={() => remove(event)} disabled={pending}>
                      Delete
                    </button>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirming(null)}>
                      Keep
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small btn-icon"
                      onClick={() => move(index, -1)}
                      disabled={pending || index === 0}
                      aria-label={`Move ${event.title} up`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small btn-icon"
                      onClick={() => move(index, 1)}
                      disabled={pending || index === order.length - 1}
                      aria-label={`Move ${event.title} down`}
                    >
                      ↓
                    </button>
                    <Link className="btn btn-secondary btn-small" href={`/dashboard/${celebration.id}/events/${event.id}`}>
                      Edit<span className="visually-hidden"> {event.title}</span>
                    </Link>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirming(event.id)}>
                      Delete<span className="visually-hidden"> {event.title}</span>
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
