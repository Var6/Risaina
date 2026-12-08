import Link from 'next/link';
import type { CSSProperties } from 'react';
import { Countdown } from '@/components/public/Countdown';
import { MoneyGiftsSection } from '@/components/public/gifts/MoneyGiftsSection';
import { GiftsLink, RegistryLink } from '@/components/public/registry/RegistryLink';
import { RegistrySection } from '@/components/public/registry/RegistrySection';
import { RsvpSection } from '@/components/public/rsvp/RsvpSection';
import { AlbumLinks, EventInvitation } from '@/components/public/photos/EventInvitation';
import { PhotoGallery } from '@/components/public/photos/PhotoGallery';
import { ShareBar } from '@/components/public/ShareBar';
import type { InvitationEventView } from '@/lib/invitation';
import { imageBox, photoSrcSet, SITE_PHOTO_PREVIEW } from '@/lib/media';
import { resolveSettings } from '../registry';
import type { TemplateProps } from '../types';
import styles from './classic.module.css';
import type { ClassicSettings } from './manifest';
import { CLASSIC_PALETTES, paletteStyle } from './palettes';

/**
 * The placeholder ("classic") invitation template (decision D3). It renders only what is in the
 * InvitationView, so the owner's reference design can replace it with no data or logic change. No server-only
 * imports: Dashboard → Design renders it in the browser as a live preview.
 */
export function ClassicTemplate({ view, embedded = false }: TemplateProps) {
  // Resolved already by buildInvitationView; resolving again keeps a hand-made view safe too.
  const settings = resolveSettings('classic', view.settings) as ClassicSettings;
  const palette = CLASSIC_PALETTES[settings.accent];
  const compact = view.mode === 'event';
  const registryPage = view.mode === 'registry';
  const giftsPage = view.mode === 'gifts';
  const photosPage = view.mode === 'photos';
  const showCountdown = settings.showCountdown && view.countdown !== null && !registryPage && !giftsPage;
  const Main = embedded ? 'div' : 'main';

  if (registryPage || giftsPage || photosPage) {
    return (
      <div
        className={`${styles.page} ${embedded ? styles.embedded : ''}`}
        data-heading={settings.headingStyle}
        data-accent={settings.accent}
        style={paletteStyle(palette) as CSSProperties}
      >
        <header className={`${styles.hero} ${styles.heroCompact}`}>
          <p className={styles.over}>
            <Link href={view.homePath}>The invitation</Link>
          </p>
          <p className={styles.names}>
            {view.names.a} <span className={styles.amp}>&amp;</span> {view.names.b}
          </p>
        </header>
        <Main className={`${styles.main} ${styles.mainWide}`} id={embedded ? undefined : 'main'}>
          {registryPage && view.registry ? (
            <div className={styles.registrySlot}>
              <RegistrySection registry={view.registry} />
            </div>
          ) : null}
          {giftsPage && view.money ? (
            <div className={styles.registrySlot}>
              <MoneyGiftsSection gifts={view.money} />
            </div>
          ) : null}
          {photosPage ? (
            <section className={styles.photos} aria-labelledby="photos-title">
              <h1 id="photos-title">Photos</h1>
              {view.gallery.length > 0 ? (
                <PhotoGallery photos={view.gallery} coupleLine={view.coupleLine} />
              ) : view.albumLinks.length === 0 ? (
                <p className={styles.muted}>No photos here yet. Please check back soon.</p>
              ) : null}
              <AlbumLinks links={view.albumLinks} pillClassName={styles.pill} />
            </section>
          ) : null}
          <p className={`${styles.center} ${styles.noPrint}`}>
            <Link className="btn btn-secondary" href={view.homePath}>
              Back to the invitation
            </Link>
          </p>
        </Main>
        <footer className={styles.footer}>
          <p>
            Made with <Link href="/">Risaina</Link> · A full invitation design is on its way.
          </p>
        </footer>
      </div>
    );
  }

  return (
    <div
      className={`${styles.page} ${embedded ? styles.embedded : ''}`}
      data-heading={settings.headingStyle}
      data-accent={settings.accent}
      style={paletteStyle(palette) as CSSProperties}
    >
      <header className={`${styles.hero} ${compact ? styles.heroCompact : ''} ${view.cover && !compact ? styles.heroWithCover : ''}`}>
        {view.cover && !compact ? (
          <figure className={styles.cover}>
            {/* The couple's cover photo (a signed link or their own link): a plain <img>, no referrer. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={view.cover.url}
              srcSet={photoSrcSet(view.cover)}
              sizes="(max-width: 800px) 100vw, 760px"
              alt={view.coupleLine ? `${view.coupleLine}` : 'The couple'}
              width={imageBox(view.cover.width, view.cover.height).width}
              height={imageBox(view.cover.width, view.cover.height).height}
              fetchPriority="high"
              decoding="async"
              referrerPolicy="no-referrer"
            />
          </figure>
        ) : null}
        <p className={styles.over}>
          {compact ? <Link href={view.homePath}>All celebrations</Link> : view.guest ? view.guest.greeting : 'You’re invited'}
        </p>
        {view.guest ? <p className={styles.guestLead}>You’re invited to celebrate with</p> : null}
        <p className={styles.names}>
          {view.names.a} <span className={styles.amp}>&amp;</span> {view.names.b}
        </p>
        {view.title ? <p className={styles.title}>{view.title}</p> : null}
        {showCountdown && view.countdown && !compact ? (
          <div className={styles.countdownSlot}>
            <Countdown target={view.countdown.target} label={view.countdown.label} />
          </div>
        ) : null}
      </header>

      <Main className={styles.main} id={embedded ? undefined : 'main'}>
        {view.guest && (view.guest.partyNote || view.guest.rsvpNote) ? (
          <section className={styles.guestNote} aria-label="Your invitation">
            {view.guest.partyNote ? <p className={styles.party}>{view.guest.partyNote}</p> : null}
            {view.guest.rsvpNote ? <p className={styles.muted}>{view.guest.rsvpNote}</p> : null}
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
            <EventCard event={view.events[0]} headingLevel={1} showSchedule={settings.showSchedule} />
            {showCountdown && view.countdown ? (
              <div className={styles.countdownSlot}>
                <Countdown target={view.countdown.target} label="until it begins" />
              </div>
            ) : null}
          </>
        ) : view.events.length > 0 ? (
          <ol className={styles.events} aria-label="Celebrations">
            {view.events.map((event) => (
              <li key={event.slug}>
                <EventCard event={event} headingLevel={2} showSchedule={settings.showSchedule} />
              </li>
            ))}
          </ol>
        ) : (
          <p className={styles.story}>The details are on their way. Please check back soon.</p>
        )}

        {view.rsvp ? (
          <div className={styles.rsvpSlot} id="rsvp">
            <RsvpSection rsvp={view.rsvp} />
          </div>
        ) : null}

        {view.registry && !compact ? (
          <section className={styles.registryCta} aria-labelledby="registry-cta">
            <h2 id="registry-cta">Gift registry</h2>
            <p>
              {view.coupleLine || 'The couple'} made a list of gifts they’d love. Reserve one so nothing arrives twice.
            </p>
            <p className={styles.center}>
              <RegistryLink registry={view.registry} className="btn btn-primary">
                See the gift registry
              </RegistryLink>
            </p>
            {view.registry.preview ? <p className={styles.muted}>Guests can open it once your site is published.</p> : null}
          </section>
        ) : null}

        {view.money && !compact ? (
          <section className={styles.registryCta} aria-labelledby="gifts-cta">
            <h2 id="gifts-cta">Send a gift</h2>
            <p>
              Your blessings mean the most. If you’d like to send money too, it goes straight to {view.coupleLine || 'the couple'}’s
              UPI.
            </p>
            <p className={styles.center}>
              <GiftsLink gifts={view.money} className="btn btn-primary">
                Send a gift
              </GiftsLink>
            </p>
            {view.money.preview ? <p className={styles.muted}>Guests can open it once your site is published.</p> : null}
          </section>
        ) : null}

        {!compact && (view.gallery.length > 0 || view.albumLinks.length > 0) ? (
          <section className={styles.photos} aria-labelledby="photos-title">
            <h2 id="photos-title">Photos</h2>
            {view.gallery.length > 0 ? (
              <PhotoGallery photos={view.gallery} limit={SITE_PHOTO_PREVIEW} morePath={view.photosPath} coupleLine={view.coupleLine} />
            ) : null}
            <AlbumLinks links={view.albumLinks} pillClassName={styles.pill} />
          </section>
        ) : null}

        {view.presenceMessage && !compact ? (
          <section className={styles.presence} aria-labelledby="presence">
            <h2 id="presence">With you in spirit</h2>
            <p>{view.presenceMessage}</p>
          </section>
        ) : null}

        {view.share ? (
          <div className={styles.shareSlot}>
            <ShareBar share={view.share} />
          </div>
        ) : null}

        {compact ? (
          <p className={`${styles.center} ${styles.noPrint}`}>
            <Link className="btn btn-secondary" href={view.homePath}>
              See every celebration
            </Link>
          </p>
        ) : null}

        <p className={styles.tz}>All times are in {view.timeZoneLabel}.</p>
      </Main>
      <footer className={styles.footer}>
        <p>
          Made with <Link href="/">Risaina</Link> · A full invitation design is on its way.
        </p>
      </footer>
    </div>
  );
}

function EventCard({
  event,
  headingLevel,
  showSchedule,
}: {
  event: InvitationEventView;
  headingLevel: 1 | 2;
  showSchedule: boolean;
}) {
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

      <EventInvitation invitation={event.invitation} eventTitle={event.title} pillClassName={styles.pill} />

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
        <a className={styles.pill} href={event.calendar.icsPath} download={`${event.slug}.ics`}>
          Add to calendar<span className="visually-hidden">: {event.title} (downloads a calendar file)</span>
        </a>
        <a className={styles.pill} href={event.calendar.googleUrl} target="_blank" rel="noopener noreferrer">
          Google Calendar<span className="visually-hidden"> (opens in a new tab)</span> ↗
        </a>
      </div>

      {event.description ? <p className={styles.description}>{event.description}</p> : null}

      {showSchedule && event.schedule.length > 0 ? (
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
