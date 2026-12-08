import type { InvitationEventView } from '@/lib/invitation';
import { mainEventOf } from '../sample';
import type { TemplateProps } from '../types';
import styles from './heritage.module.css';

/**
 * Heritage (stage 11, "Coming soon"): deep maroon and gold, a scalloped arch over the names and ornamental
 * corners. Preview only: it renders the sample InvitationView on /templates/heritage and never a real site.
 * Every ornament is drawn here in SVG or CSS.
 */
export function HeritageTemplate({ view, embedded = false }: TemplateProps) {
  const Main = embedded ? 'div' : 'main';
  const main = mainEventOf(view);
  return (
    <div className={`${styles.page} ${embedded ? styles.embedded : ''}`}>
      <div className={styles.frame}>
        <Corner className={`${styles.corner} ${styles.tl}`} />
        <Corner className={`${styles.corner} ${styles.tr}`} />
        <Corner className={`${styles.corner} ${styles.bl}`} />
        <Corner className={`${styles.corner} ${styles.br}`} />

        <header className={styles.hero}>
          <Arch className={styles.arch} />
          <p className={styles.over}>Together with their families</p>
          <h1 className={styles.names}>
            <span>{view.names.a}</span>
            <span className={styles.amp} aria-hidden="true">
              &amp;
            </span>
            <span className="visually-hidden"> and </span>
            <span>{view.names.b}</span>
          </h1>
          <Motif className={styles.motif} />
          {main ? (
            <p className={styles.date}>
              <time dateTime={main.startsAt}>{main.dateLabel}</time>
            </p>
          ) : null}
        </header>

        <Main className={styles.main} id={embedded ? undefined : 'main'}>
          {view.story ? <p className={styles.story}>{view.story}</p> : null}

          {view.events.length > 0 ? (
            <ol className={styles.events} aria-label="Celebrations">
              {view.events.map((event) => (
                <li key={event.slug}>
                  <EventCard event={event} />
                </li>
              ))}
            </ol>
          ) : (
            <p className={styles.story}>The details are on their way.</p>
          )}

          {view.presenceMessage ? (
            <section className={styles.presence} aria-labelledby="heritage-presence">
              <Motif className={styles.motifSmall} />
              <h2 id="heritage-presence">With your blessings</h2>
              <p>{view.presenceMessage}</p>
            </section>
          ) : null}

          <p className={styles.tz}>All times are in {view.timeZoneLabel}.</p>
        </Main>
      </div>
    </div>
  );
}

function EventCard({ event }: { event: InvitationEventView }) {
  return (
    <article className={styles.event}>
      <h2 className={styles.eventTitle}>{event.title}</h2>
      <p className={styles.when}>
        <time className={styles.nowrap} dateTime={event.startsAt}>
          {event.dateLabel}
        </time>
        <span className={styles.dot} aria-hidden="true">
          ◆
        </span>
        <span className={styles.nowrap}>{event.timeLabel}</span>
      </p>
      {event.venueName || event.venueAddress ? (
        <p className={styles.venue}>
          {event.venueName ? <strong>{event.venueName}</strong> : null}
          {event.venueName && event.venueAddress ? <br /> : null}
          {event.venueAddress}
        </p>
      ) : null}
      {event.description ? <p className={styles.description}>{event.description}</p> : null}
      {event.schedule.length > 0 ? (
        <ol className={styles.schedule} aria-label={`${event.title} schedule`}>
          {event.schedule.map((row, i) => (
            <li key={`${row.time}-${i}`}>
              <time>{row.timeLabel}</time>
              <span>
                {row.title}
                {row.note ? <em> · {row.note}</em> : null}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {event.dressCode ? (
        <p className={styles.dress}>
          <span>Dress code</span> {event.dressCode}
        </p>
      ) : null}
    </article>
  );
}

/** A corner flourish: two nested rounded rules, a bud and two leaves. Drawn for the top left; CSS mirrors it. */
function Corner({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 80 80" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.4">
        <path d="M4 78 V24 Q4 4 24 4 H78" />
        <path d="M11 78 V28 Q11 11 28 11 H78" />
      </g>
      <g fill="currentColor">
        <circle cx="22" cy="22" r="4.5" />
        <path d="M22 31 Q15 41 22 52 Q29 41 22 31 Z" />
        <path d="M31 22 Q41 15 52 22 Q41 29 31 22 Z" />
        <circle cx="22" cy="60" r="2" />
        <circle cx="60" cy="22" r="2" />
      </g>
    </svg>
  );
}

/** A scalloped arch (a toran of hanging drops) above the names. */
function Arch({ className }: { className: string }) {
  const drops = Array.from({ length: 13 }, (_, i) => 20 + i * 20);
  return (
    <svg className={className} viewBox="0 0 280 70" aria-hidden="true" focusable="false">
      <path d="M8 10 H272" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 16 H272" stroke="currentColor" strokeWidth="0.8" />
      {drops.map((x, i) => (
        <g key={x} fill="currentColor">
          <path d={`M${x - 8} 16 Q${x} ${i % 2 === 0 ? 34 : 28} ${x + 8} 16 Z`} opacity="0.85" />
          <circle cx={x} cy={i % 2 === 0 ? 42 : 35} r={i % 2 === 0 ? 3 : 2} />
          {i === 6 ? <path d={`M${x} 46 Q${x - 7} 56 ${x} 66 Q${x + 7} 56 ${x} 46 Z`} /> : null}
        </g>
      ))}
    </svg>
  );
}

/** A small lotus between rules, used as a divider. */
function Motif({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 160 28" aria-hidden="true" focusable="false">
      <path d="M4 18 H56 M104 18 H156" stroke="currentColor" strokeWidth="1" />
      <g fill="currentColor">
        <path d="M80 2 Q72 12 80 24 Q88 12 80 2 Z" />
        <path d="M80 24 Q66 20 62 8 Q74 10 80 24 Z" opacity="0.8" />
        <path d="M80 24 Q94 20 98 8 Q86 10 80 24 Z" opacity="0.8" />
        <circle cx="60" cy="18" r="2" />
        <circle cx="100" cy="18" r="2" />
      </g>
    </svg>
  );
}
