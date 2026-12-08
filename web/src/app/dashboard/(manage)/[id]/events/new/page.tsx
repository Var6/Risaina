import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EventForm } from '@/components/dashboard/EventForm';
import { friendlyError } from '@/lib/errors';
import { LIMITS } from '@/lib/events';
import { getCelebration } from '@/lib/server/data';
import styles from '@/app/dashboard/dashboard.module.css';

export const metadata: Metadata = { title: 'Add an event' };

export default async function NewEventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const res = await getCelebration(id);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return (
      <div className="alert alert-error" role="alert">
        {friendlyError(res.error, res.status)} <Link href={`/dashboard/${id}/events/new`}>Try again</Link>
      </div>
    );
  }
  const { celebration, events } = res.data;
  return (
    <div className="narrow stack">
      <div>
        <Link className={styles.back} href={`/dashboard/${id}#events`}>
          ← {celebration.title}
        </Link>
        <h1 style={{ fontSize: 'clamp(2rem, 5vw, 2.6rem)' }}>
          Add an <em>event</em>
        </h1>
        <p className="hint">Have your own invitation card? Once the event is saved, open it again to add pictures, a PDF or a link.</p>
      </div>
      {events.length >= LIMITS.eventsPerCelebration ? (
        <div className="alert alert-warning" role="status">
          A celebration can have up to {LIMITS.eventsPerCelebration} events. Delete one to add another.
        </div>
      ) : (
        <EventForm celebrationId={celebration.id} celebrationSlug={celebration.slug} timeZone={celebration.timeZone} />
      )}
    </div>
  );
}
