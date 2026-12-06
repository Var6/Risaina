import Link from 'next/link';
import { Countdown } from '@/components/public/Countdown';
import { ShareBar } from '@/components/public/ShareBar';
import styles from '@/components/public/public.module.css';
import type { InvitationEventView, InvitationView } from '@/lib/invitation';

/**
 * The placeholder ("classic") invitation template. Deliberately simple: the owner's reference design replaces
 * it in stage 4. It renders only what is in the InvitationView, so swapping it changes no data or logic (D3).
 */
export function ClassicTemplate({ view }: { view: InvitationView }) {
  const compact = view.mode === 'event';
  return (
    <div className={styles.page}>
      <header className={`${styles.hero} ${compact ? styles.heroCompact : ''}`}>
        <p className={styles.over}>
          {compact ? <Link href={view.homePath}>All celebrations</Link> : view.guest ? view.guest.greeting : 'You’re invited'}
        </p>
        {view.guest ? <p className={styles.guestLead}>You’re invited to celebrate with</p> : null}
        <p className={styles.names}>
          {view.names.a} <span className={styles.amp}>&amp;</span> {view.names.b}
        </p>
        {view.title ? <p className={styles.title}>{view.title}</p> : null}
        {view.countdown && !compact ? <Countdown target={view.countdown.target} label={view.countdown.label} /> : null}
      </header>

      <main className={styles.main} id="main">
        {view.guest ? (
          <section className={styles.guestNote} aria-label="Your invitation">
            {view.guest.partyNote ? <p className={styles.party}>{view.guest.partyNote}</p> : null}
            <p className={styles.rsvpSoon}>{view.guest.rsvpNote}</p>
          </section>
        ) : null}

        {view.story && !compact ? (
          <>
            <p className={styles.story}>{view.story}</p>
            <hr className={styles.divider} />
          </>
        ) : null}

        {compact && view.events[0] ? (
          <>
            <EventCard event={view.events[0]} headingLevel={1} />
            {view.countdown ? <Countdown target={view.countdown.target} label="until it begins" /> : null}
          </>
        ) : view.events.length > 0 ? (
          <ol className={styles.events} aria-label="Celebrations">
            {view.events.map((event) => (
              <li key={event.slug}>
                <EventCard event={event} headingLevel={2} />
              </li>
            ))}
          </ol>
        ) : (
          <p className={styles.story}>The details are on their way. Please check back soon.</p>
        )}

        {view.presenceMessage && !compact ? (
          <section className={styles.presence} aria-labelledby="presence">
            <h2 id="presence">With you in spirit</h2>
            <p>{view.presenceMessage}</p>
          </section>
        ) : null}

        {view.share ? <ShareBar share={view.share} /> : null}

        {compact ? (
          <p className={styles.center}>
            <Link className="btn btn-secondary" href={view.homePath}>
              See every celebration
            </Link>
          </p>
        ) : null}

        <p className={styles.tz}>All times are in {view.timeZoneLabel}.</p>
      </main>
      <footer className={styles.footer}>
        <p>
          Made with <Link href="/">Risaina</Link> · A full invitation design is on its way.
        </p>
      </footer>
    </div>
  );
}

function EventCard({ event, headingLevel }: { event: InvitationEventView; headingLevel: 1 | 2 }) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  const SubHeading = headingLevel === 1 ? 'h2' : 'h3';
  return (
    <article className={styles.event}>
      <span className={styles.eventEmoji} aria-hidden="true">
        {event.emoji}
      </span>
      <Heading className={styles.eventTitle}>{event.path ? <Link href={event.path}>{event.title}</Link> : event.title}</Heading>
      <p className={styles.when}>
        <time dateTime={event.startsAt}>{event.dateLabel}</time>
        <br />
        {event.timeLabel}
      </p>

      {event.venueName || event.venueAddress ? (
        <div className={styles.venue}>
          {event.venueName ? <p className={styles.venueName}>{event.venueName}</p> : null}
          {event.venueAddress ? <p className={styles.venueAddress}>{event.venueAddress}</p> : null}
        </div>
      ) : null}

      <div className={styles.eventLinks}>
        {event.mapUrl ? (
          <a className={styles.pill} href={event.mapUrl} target="_blank" rel="noopener noreferrer nofollow">
            Open in maps<span className="visually-hidden"> (opens in a new tab)</span> ↗
          </a>
        ) : null}
        <a className={styles.pill} href={event.calendar.icsPath} download>
          Add to calendar<span className="visually-hidden">: {event.title} (downloads a calendar file)</span>
        </a>
        <a className={styles.pill} href={event.calendar.googleUrl} target="_blank" rel="noopener noreferrer">
          Google Calendar<span className="visually-hidden"> (opens in a new tab)</span> ↗
        </a>
      </div>

      {event.description ? <p className={styles.description}>{event.description}</p> : null}

      {event.schedule.length > 0 ? (
        <div className={styles.schedule}>
          <SubHeading className={styles.scheduleTitle}>Schedule</SubHeading>
          <ol>
            {event.schedule.map((row, i) => (
              <li key={`${row.time}-${i}`}>
                <span className={styles.scheduleTime}>
                  <time>{row.timeLabel}</time>
                </span>
                <span>
                  {row.title}
                  {row.note ? <span className={styles.scheduleNote}>{row.note}</span> : null}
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
