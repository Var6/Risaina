import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Countdown } from '@/components/public/Countdown';
import { parseEmbedEvent, parseEmbedTheme, pickEmbedEvent } from '@/lib/embed';
import { kindEmoji } from '@/lib/events';
import { eventPath } from '@/lib/invitation';
import { getPublicCelebration } from '@/lib/public';
import { coupleNames } from '@/lib/share';
import { siteUrl } from '@/lib/site';
import { formatLongDate, formatTimeRange } from '@/lib/time';
import styles from './embed.module.css';

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPublicCelebration(slug);
  const couple = data ? coupleNames(data.celebration.partnerNames) : '';
  return {
    title: { absolute: couple ? `Invitation · ${couple}` : 'Invitation' },
    // Shown inside other websites; never a page of its own in search results (also sent as X-Robots-Tag).
    robots: { index: false, follow: false },
  };
}

/**
 * /{slug}/embed (stage 10): a small card for a couple's blog or a friend's page, in an iframe: the names, the next event's
 * date and place, a live countdown and a button to the site (in a new tab). Only this route may be framed (see
 * next.config.ts). Public data only: no cookies (the session proxy doesn't run here), no guest data. An unpublished
 * site is a 404. `?event=` picks an event; `?theme=light|dark` overrides the visitor's own setting.
 */
export default async function EmbedPage({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const data = await getPublicCelebration(slug);
  if (!data) notFound();
  const { celebration, events } = data;
  const theme = parseEmbedTheme(query.theme);
  const wanted = parseEmbedEvent(query.event);
  // eslint-disable-next-line react-hooks/purity -- rendered per request: "the next event" is worked out now.
  const event = pickEmbedEvent(events, Date.now(), wanted);
  const tz = celebration.timeZone;
  const site = siteUrl();
  const href = `${site}${event && wanted === event.slug ? eventPath(celebration.slug, event.slug) : `/${celebration.slug}`}`;
  const place = event ? [event.venue.name, event.venue.address?.split('\n')[0]].filter((s) => s && s.trim()).join(', ') : '';

  return (
    <div className={styles.frame} data-theme={theme}>
      <main className={styles.card}>
        <p className={styles.over}>You’re invited</p>
        <h1 className={styles.names}>
          {celebration.partnerNames.a} <span className={styles.amp}>&amp;</span> {celebration.partnerNames.b}
        </h1>
        {event ? (
          <>
            <p className={styles.event}>
              <span aria-hidden="true">{kindEmoji(event.kind)} </span>
              {event.title}
            </p>
            <p className={styles.when}>
              <time dateTime={event.startsAt}>{formatLongDate(event.startsAt, tz)}</time> · {formatTimeRange(event.startsAt, event.endsAt, tz)}
            </p>
            {place ? <p className={styles.where}>{place}</p> : null}
            <div className={styles.countdown}>
              <Countdown target={event.startsAt} label="until it begins" />
            </div>
          </>
        ) : (
          <p className={styles.when}>The details are on their way.</p>
        )}
        <a className={styles.button} href={href} target="_blank" rel="noopener noreferrer">
          View the invitation and RSVP<span className="visually-hidden"> (opens in a new tab)</span>
        </a>
        <p className={styles.made}>
          Made with{' '}
          <a href={site} target="_blank" rel="noopener noreferrer">
            Risaina
          </a>
        </p>
      </main>
    </div>
  );
}
