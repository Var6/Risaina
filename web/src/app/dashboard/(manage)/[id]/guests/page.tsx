import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CelebrationTabs } from '@/components/dashboard/CelebrationTabs';
import { GuestsManager } from '@/components/dashboard/guests/GuestsManager';
import { friendlyError } from '@/lib/errors';
import { guestErrorMessage } from '@/lib/guests';
import { getCelebration, getGuestsFirstPage } from '@/lib/server/data';
import styles from '@/app/dashboard/dashboard.module.css';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const res = await getCelebration(id);
  return { title: res.ok ? `Guests · ${res.data.celebration.title}` : 'Guests' };
}

/** Dashboard → Guests (stage 3): the guest list and their personal invitation links. */
export default async function GuestsPage({ params }: Props) {
  const { id } = await params;
  const [res, guests] = await Promise.all([getCelebration(id), getGuestsFirstPage(id)]);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return (
      <div className="alert alert-error" role="alert">
        <p>{friendlyError(res.error, res.status)}</p>
        <p>
          <Link href={`/dashboard/${id}/guests`}>Try again</Link> · <Link href="/dashboard">Your celebrations</Link>
        </p>
      </div>
    );
  }
  const { celebration, events } = res.data;

  return (
    <div className="stack">
      <div>
        <Link className={styles.back} href="/dashboard">
          ← Your celebrations
        </Link>
        <div className={styles.pageHead} style={{ marginBottom: 0 }}>
          <div>
            <p className="overline">Guests</p>
            <h1>{celebration.title}</h1>
          </div>
        </div>
        <CelebrationTabs id={celebration.id} active="guests" />
      </div>

      {guests.ok ? (
        <GuestsManager
          celebration={celebration}
          events={events.map((e) => ({ id: e.id, title: e.title }))}
          initialPage={guests.data}
        />
      ) : (
        <div className="alert alert-error" role="alert">
          <p>{guestErrorMessage(guests.error, guests.status, 'list')}</p>
          <p>
            <Link href={`/dashboard/${id}/guests`}>Try again</Link>
          </p>
        </div>
      )}
    </div>
  );
}
