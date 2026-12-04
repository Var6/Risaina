import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DeleteCelebration } from '@/components/dashboard/DeleteCelebration';
import { EventsSection } from '@/components/dashboard/EventsSection';
import { SettingsForm } from '@/components/dashboard/SettingsForm';
import { StatusCard } from '@/components/dashboard/StatusCard';
import { friendlyError } from '@/lib/errors';
import { getCelebration } from '@/lib/server/data';
import { siteHost, siteUrl } from '@/lib/site';
import { zoneOptions } from '@/lib/zones';
import styles from '../dashboard.module.css';

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const res = await getCelebration(id);
  return { title: res.ok ? res.data.celebration.title : 'Celebration' };
}

export default async function CelebrationPage({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const res = await getCelebration(id);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return (
      <div className="alert alert-error" role="alert">
        <p>{friendlyError(res.error, res.status)}</p>
        <p>
          <Link href={`/dashboard/${id}`}>Try again</Link> · <Link href="/dashboard">Your celebrations</Link>
        </p>
      </div>
    );
  }
  const { celebration, events } = res.data;
  const notice = query.saved === 'event' ? 'Event saved.' : null;

  return (
    <div className="stack">
      <div>
        <Link className={styles.back} href="/dashboard">
          ← Your celebrations
        </Link>
        <div className={styles.pageHead} style={{ marginBottom: 0 }}>
          <div>
            <p className="overline">{celebration.role === 'partner' ? 'Shared with you by your partner' : 'Celebration'}</p>
            <h1>{celebration.title}</h1>
          </div>
        </div>
      </div>

      {query.created ? (
        <div className="alert alert-success" role="status">
          Your celebration is ready. Next, add your events, then publish when you&apos;re happy with it.
        </div>
      ) : null}

      <div className={styles.overview}>
        <div className={styles.main_col}>
          <EventsSection celebration={celebration} events={events} notice={notice} />
          <SettingsForm celebration={celebration} host={siteHost()} zones={zoneOptions()} />
        </div>
        <aside className={styles.side} aria-label="Publishing and sharing">
          <div className={styles.statusSlot}>
            <StatusCard celebration={celebration} siteUrl={siteUrl()} eventCount={events.length} />
          </div>
          <section className="card stack-sm" aria-labelledby="partner-title">
            <h2 id="partner-title" className="card-title">
              Your partner
            </h2>
            <p className="hint">
              {celebration.role === 'partner'
                ? 'You can edit and publish this site together.'
                : 'Soon you’ll be able to invite your partner with a secure link, so you can edit together. If you’re already paired in the Risaina app, they can manage this site with the same account.'}
            </p>
            {celebration.role === 'owner' ? <span className="badge">Partner invites arrive in the next update</span> : null}
          </section>
          {celebration.role === 'owner' ? (
            <DeleteCelebration id={celebration.id} slug={celebration.slug} title={celebration.title} />
          ) : null}
        </aside>
      </div>
    </div>
  );
}
