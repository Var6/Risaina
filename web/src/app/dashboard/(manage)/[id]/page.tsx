import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CelebrationTabs } from '@/components/dashboard/CelebrationTabs';
import { DeleteCelebration } from '@/components/dashboard/DeleteCelebration';
import { EventsSection } from '@/components/dashboard/EventsSection';
import { PartnerSection } from '@/components/dashboard/PartnerSection';
import { SettingsForm } from '@/components/dashboard/SettingsForm';
import { StatusCard } from '@/components/dashboard/StatusCard';
import { friendlyError } from '@/lib/errors';
import { getCelebration, getMe } from '@/lib/server/data';
import { siteHost, siteUrl } from '@/lib/site';
import { zoneOptions } from '@/lib/zones';
import styles from '@/app/dashboard/dashboard.module.css';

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
  const me = await getMe();
  const partnerName = me.ok ? (me.data.partner?.displayName ?? null) : null;
  const notice = query.saved === 'event' ? 'Event saved.' : null;

  return (
    <div className="stack">
      <div>
        <Link className={styles.back} href="/dashboard">
          ← Your celebrations
        </Link>
        <div className={styles.pageHead} style={{ marginBottom: 0 }}>
          <div>
            <p className="overline">
              {celebration.role === 'partner' ? `Shared by ${partnerName ?? 'your partner'}` : 'Celebration'}
            </p>
            <h1>{celebration.title}</h1>
          </div>
        </div>
        <CelebrationTabs id={celebration.id} active="overview" />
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
          <PartnerSection />
          {celebration.role === 'owner' ? (
            <DeleteCelebration id={celebration.id} slug={celebration.slug} title={celebration.title} />
          ) : null}
        </aside>
      </div>
    </div>
  );
}
