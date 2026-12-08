import type { InvitationEventView } from '@/lib/invitation';
import { mainEventOf } from '../sample';
import type { TemplateProps } from '../types';
import styles from './minimal.module.css';

/**
 * Minimal (stage 11, "Coming soon"): modern and editorial. Large sans type set flush left, numbered events on a
 * grid, hairline rules and a lot of white space. Preview only: it renders the sample InvitationView on
 * /templates/minimal and never a real site.
 */
export function MinimalTemplate({ view, embedded = false }: TemplateProps) {
  const Main = embedded ? 'div' : 'main';
  const main = mainEventOf(view);
  return (
    <div className={`${styles.page} ${embedded ? styles.embedded : ''}`}>
      <header className={styles.hero}>
        <p className={styles.over}>
          <span>The wedding of</span>
          {main ? <time dateTime={main.startsAt}>{main.dateLabel}</time> : null}
        </p>
        <h1 className={styles.names}>
          <span>{view.names.a}</span>
          <span>
            <span className={styles.amp}>&amp;</span> {view.names.b}
          </span>
        </h1>
        <svg className={styles.mark} viewBox="0 0 64 8" aria-hidden="true" focusable="false">
          <rect x="0" y="3" width="40" height="2" fill="currentColor" />
          <circle cx="56" cy="4" r="4" fill="currentColor" />
        </svg>
      </header>

      <Main className={styles.main} id={embedded ? undefined : 'main'}>
        {view.story ? (
          <section className={styles.row} aria-label="Our story">
            <p className={styles.label}>Our story</p>
            <p className={styles.story}>{view.story}</p>
          </section>
        ) : null}

        {view.events.length > 0 ? (
          <ol className={styles.events} aria-label="Celebrations">
            {view.events.map((event, i) => (
              <li key={event.slug} className={styles.row}>
                <p className={styles.label} aria-hidden="true">
                  {String(i + 1).padStart(2, '0')}
                </p>
                <EventBlock event={event} />
              </li>
            ))}
          </ol>
        ) : (
          <p className={styles.story}>The details are on their way.</p>
        )}

        {view.presenceMessage ? (
          <section className={styles.row} aria-labelledby="minimal-presence">
            <p className={styles.label} aria-hidden="true">
              —
            </p>
            <div>
              <h2 id="minimal-presence" className={styles.eventTitle}>
                From afar
              </h2>
              <p className={styles.muted}>{view.presenceMessage}</p>
            </div>
          </section>
        ) : null}

        <p className={styles.tz}>All times are in {view.timeZoneLabel}.</p>
      </Main>
    </div>
  );
}

function EventBlock({ event }: { event: InvitationEventView }) {
  return (
    <article className={styles.event}>
      <h2 className={styles.eventTitle}>{event.title}</h2>
      <dl className={styles.facts}>
        <div>
          <dt>When</dt>
          <dd>
            <time dateTime={event.startsAt}>{event.dateLabel}</time>
            <br />
            {event.timeLabel}
          </dd>
        </div>
        {event.venueName || event.venueAddress ? (
          <div>
            <dt>Where</dt>
            <dd>
              {event.venueName}
              {event.venueName && event.venueAddress ? <br /> : null}
              {event.venueAddress}
            </dd>
          </div>
        ) : null}
        {event.dressCode ? (
          <div>
            <dt>Wear</dt>
            <dd>{event.dressCode}</dd>
          </div>
        ) : null}
      </dl>
      {event.description ? <p className={styles.muted}>{event.description}</p> : null}
      {event.schedule.length > 0 ? (
        <ol className={styles.schedule} aria-label={`${event.title} schedule`}>
          {event.schedule.map((row, i) => (
            <li key={`${row.time}-${i}`}>
              <time>{row.timeLabel}</time>
              <span>
                {row.title}
                {row.note ? <span className={styles.muted}> · {row.note}</span> : null}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </article>
  );
}
