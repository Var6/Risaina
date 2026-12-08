import type { InvitationEventView } from '@/lib/invitation';
import { mainEventOf } from '../sample';
import type { TemplateProps } from '../types';
import styles from './garden.module.css';

/**
 * Garden (stage 11, "Coming soon"): soft pastels, arched cards and simple botanicals. Preview only: it renders the
 * sample InvitationView on /templates/garden and never a real site. Every flower and leaf is drawn here in SVG.
 */
export function GardenTemplate({ view, embedded = false }: TemplateProps) {
  const Main = embedded ? 'div' : 'main';
  const main = mainEventOf(view);
  return (
    <div className={`${styles.page} ${embedded ? styles.embedded : ''}`}>
      <Sprig className={`${styles.sprig} ${styles.sprigLeft}`} />
      <Sprig className={`${styles.sprig} ${styles.sprigRight}`} />

      <header className={styles.hero}>
        <Wreath className={styles.wreath} />
        <p className={styles.over}>Please join us</p>
        <h1 className={styles.names}>
          {view.names.a}
          <span className={styles.amp}> &amp; </span>
          {view.names.b}
        </h1>
        {main ? (
          <p className={styles.date}>
            <time dateTime={main.startsAt}>{main.dateLabel}</time>
            {main.venueAddress ? <span> · {main.venueAddress}</span> : null}
          </p>
        ) : null}
      </header>

      <Main className={styles.main} id={embedded ? undefined : 'main'}>
        {view.story ? (
          <section className={styles.storyCard} aria-label="Our story">
            <Blossom className={styles.blossom} />
            <p>{view.story}</p>
          </section>
        ) : null}

        {view.events.length > 0 ? (
          <ol className={styles.events} aria-label="Celebrations">
            {view.events.map((event, i) => (
              <li key={event.slug} className={styles[`tint${i % 3}`]}>
                <EventCard event={event} />
              </li>
            ))}
          </ol>
        ) : (
          <p className={styles.storyCard}>The details are on their way.</p>
        )}

        {view.presenceMessage ? (
          <section className={styles.presence} aria-labelledby="garden-presence">
            <Vine className={styles.vine} />
            <h2 id="garden-presence">With you in spirit</h2>
            <p>{view.presenceMessage}</p>
          </section>
        ) : null}

        <p className={styles.tz}>All times are in {view.timeZoneLabel}.</p>
      </Main>
    </div>
  );
}

function EventCard({ event }: { event: InvitationEventView }) {
  return (
    <article className={styles.event}>
      <Blossom className={styles.eventBlossom} />
      <h2 className={styles.eventTitle}>{event.title}</h2>
      <p className={styles.when}>
        <time dateTime={event.startsAt}>{event.dateLabel}</time>
        <br />
        {event.timeLabel}
      </p>
      {event.venueName || event.venueAddress ? (
        <p className={styles.venue}>
          {event.venueName}
          {event.venueName && event.venueAddress ? ', ' : null}
          {event.venueAddress}
        </p>
      ) : null}
      {event.description ? <p className={styles.description}>{event.description}</p> : null}
      {event.schedule.length > 0 ? (
        <ol className={styles.schedule} aria-label={`${event.title} schedule`}>
          {event.schedule.map((row, i) => (
            <li key={`${row.time}-${i}`}>
              <time>{row.timeLabel}</time> {row.title}
              {row.note ? <span className={styles.note}> {row.note}</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
      {event.dressCode ? <p className={styles.dress}>Dress code: {event.dressCode}</p> : null}
    </article>
  );
}

/** A five-petal flower with a centre. */
function Flower({ x, y, r, petal, centre }: { x: number; y: number; r: number; petal: string; centre: string }) {
  return (
    <g>
      {[0, 72, 144, 216, 288].map((deg) => (
        <ellipse key={deg} cx={x} cy={y - r} rx={r * 0.62} ry={r} fill={petal} transform={`rotate(${deg} ${x} ${y})`} />
      ))}
      <circle cx={x} cy={y} r={r * 0.45} fill={centre} />
    </g>
  );
}

/** A leaf along a stem, pointing at `deg`. */
function Leaf({ x, y, deg, size = 1 }: { x: number; y: number; deg: number; size?: number }) {
  return (
    <path
      d={`M${x} ${y} q${8 * size} ${-10 * size} ${20 * size} ${-6 * size} q${-6 * size} ${11 * size} ${-20 * size} ${6 * size} z`}
      transform={`rotate(${deg} ${x} ${y})`}
    />
  );
}

/** A tall stem with leaves and three flowers, for the page's top corners. */
function Sprig({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 120 220" aria-hidden="true" focusable="false">
      <path d="M20 218 C30 160 40 110 70 40" fill="none" stroke="#8aa889" strokeWidth="2" />
      <path d="M38 140 C55 120 70 118 92 110" fill="none" stroke="#8aa889" strokeWidth="1.6" />
      <g fill="#a9c2a3">
        <Leaf x={26} y={180} deg={-30} />
        <Leaf x={32} y={150} deg={190} />
        <Leaf x={44} y={118} deg={-50} />
        <Leaf x={52} y={96} deg={200} size={0.9} />
        <Leaf x={70} y={118} deg={-10} size={0.8} />
      </g>
      <Flower x={70} y={38} r={12} petal="#f2c4cc" centre="#e7a76c" />
      <Flower x={94} y={108} r={9} petal="#d9c8ef" centre="#e7a76c" />
      <Flower x={52} y={74} r={6} petal="#fde2c8" centre="#d98f7e" />
    </svg>
  );
}

/** A small ring of leaves and flowers above the names. */
function Wreath({ className }: { className: string }) {
  const leaves = Array.from({ length: 14 }, (_, i) => i);
  return (
    <svg className={className} viewBox="0 0 160 90" aria-hidden="true" focusable="false">
      <path d="M20 70 Q80 -6 140 70" fill="none" stroke="#8aa889" strokeWidth="1.6" />
      <g fill="#a9c2a3">
        {leaves.map((i) => {
          const t = (i + 0.5) / leaves.length;
          // On the arc's quadratic curve: (20,70) → control (80,-6) → (140,70).
          const x = 20 + 120 * t;
          const y = 70 - 152 * t * (1 - t);
          return <Leaf key={i} x={x} y={y} deg={i % 2 === 0 ? -120 + t * 60 : 60 + t * 60} size={0.55} />;
        })}
      </g>
      <Flower x={80} y={30} r={9} petal="#f2c4cc" centre="#e7a76c" />
      <Flower x={52} y={42} r={5.5} petal="#d9c8ef" centre="#e7a76c" />
      <Flower x={108} y={42} r={5.5} petal="#fde2c8" centre="#d98f7e" />
    </svg>
  );
}

/** One flower with two leaves. */
function Blossom({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 60 40" aria-hidden="true" focusable="false">
      <g fill="#a9c2a3">
        <Leaf x={30} y={26} deg={160} size={0.9} />
        <Leaf x={30} y={26} deg={20} size={0.9} />
      </g>
      <Flower x={30} y={20} r={8} petal="#f2c4cc" centre="#e7a76c" />
    </svg>
  );
}

/** A low trailing vine with buds. */
function Vine({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 200 30" aria-hidden="true" focusable="false">
      <path d="M4 18 C40 2 60 30 100 16 C140 2 160 30 196 14" fill="none" stroke="#8aa889" strokeWidth="1.4" />
      <g fill="#a9c2a3">
        <Leaf x={40} y={12} deg={-40} size={0.5} />
        <Leaf x={70} y={20} deg={150} size={0.5} />
        <Leaf x={130} y={12} deg={-40} size={0.5} />
        <Leaf x={160} y={20} deg={150} size={0.5} />
      </g>
      <Flower x={100} y={15} r={5} petal="#f2c4cc" centre="#e7a76c" />
    </svg>
  );
}
