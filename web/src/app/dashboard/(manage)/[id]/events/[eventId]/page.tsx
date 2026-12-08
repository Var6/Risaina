import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EventEditor } from '@/components/dashboard/EventEditor';
import { friendlyError } from '@/lib/errors';
import { mediaReadFrom } from '@/lib/media-admin';
import { getCelebration, getMedia, OBJECT_ID } from '@/lib/server/data';
import { siteUrl } from '@/lib/site';
import styles from '@/app/dashboard/dashboard.module.css';

type Props = { params: Promise<{ id: string; eventId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id, eventId } = await params;
  const res = await getCelebration(id);
  const event = res.ok ? res.data.events.find((e) => e.id === eventId) : undefined;
  return { title: event ? `Edit ${event.title}` : 'Edit event' };
}

export default async function EditEventPage({ params }: Props) {
  const { id, eventId } = await params;
  // Stage 10: the event's own invitation items, read alongside (an older server answers 404: the section says so).
  const [res, invitationRes] = await Promise.all([
    getCelebration(id),
    OBJECT_ID.test(eventId) ? getMedia(id, 'invitation', eventId) : null,
  ]);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return (
      <div className="alert alert-error" role="alert">
        {friendlyError(res.error, res.status)} <Link href={`/dashboard/${id}/events/${eventId}`}>Try again</Link>
      </div>
    );
  }
  const { celebration, events } = res.data;
  const event = events.find((e) => e.id === eventId);
  if (!event) notFound();
  const published = celebration.status === 'published';

  return (
    <div className="narrow stack">
      <div>
        <Link className={styles.back} href={`/dashboard/${id}#events`}>
          ← {celebration.title}
        </Link>
        <h1 style={{ fontSize: 'clamp(2rem, 5vw, 2.6rem)' }}>
          Edit <em>{event.title}</em>
        </h1>
        {published ? (
          <p className="hint">
            Guests see this event at{' '}
            <a href={`${siteUrl()}/${celebration.slug}/${event.slug}`} target="_blank" rel="noopener noreferrer">
              {siteUrl().replace(/^https?:\/\//, '')}/{celebration.slug}/{event.slug}
            </a>
          </p>
        ) : null}
      </div>
      <EventEditor
        key={event.version}
        celebrationId={celebration.id}
        celebrationSlug={celebration.slug}
        timeZone={celebration.timeZone}
        event={event}
        invitation={invitationRes ? mediaReadFrom(invitationRes) : { kind: 'unsupported' }}
      />
    </div>
  );
}
