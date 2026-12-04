import Link from 'next/link';
import { kindEmoji } from '@/lib/events';
import { formatHHmm, formatLongDate, formatTimeRange } from '@/lib/time';
import type { PublicEvent } from '@/lib/types';
import styles from './public.module.css';

/** One event, as guests see it on the placeholder ("classic") template. */
export function EventDetails({
  event,
  timeZone,
  href,
  headingLevel = 2,
}: {
  event: PublicEvent;
  timeZone: string;
  href?: string;
  headingLevel?: 2 | 1;
}) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <article className={styles.event}>
      <span className={styles.eventEmoji} aria-hidden="true">
        {kindEmoji(event.kind)}
      </span>
      <Heading className={styles.eventTitle}>{href ? <Link href={href}>{event.title}</Link> : event.title}</Heading>
      <p className={styles.when}>
        <time dateTime={event.startsAt}>{formatLongDate(event.startsAt, timeZone)}</time>
        <br />
        {formatTimeRange(event.startsAt, event.endsAt, timeZone)}
      </p>

      {event.venue.name || event.venue.address ? (
        <div className={styles.venue}>
          {event.venue.name ? <p className={styles.venueName}>{event.venue.name}</p> : null}
          {event.venue.address ? <p className={styles.venueAddress}>{event.venue.address}</p> : null}
        </div>
      ) : null}
      {event.venue.mapUrl ? (
        <a className={styles.mapLink} href={event.venue.mapUrl} target="_blank" rel="noopener noreferrer nofollow">
          Open in maps ↗
        </a>
      ) : null}

      {event.description ? <p className={styles.description}>{event.description}</p> : null}

      {event.schedule.length > 0 ? (
        <div className={styles.schedule}>
          <h3 className={styles.scheduleTitle}>Schedule</h3>
          <ol>
            {event.schedule.map((item, i) => (
              <li key={`${item.time}-${i}`}>
                <span className={styles.scheduleTime}>{formatHHmm(item.time)}</span>
                <span>
                  {item.title}
                  {item.note ? <span className={styles.scheduleNote}>{item.note}</span> : null}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {event.dressCode ? (
        <p className={styles.dress}>
          <span>Dress code</span> {event.dressCode}
        </p>
      ) : null}
    </article>
  );
}
