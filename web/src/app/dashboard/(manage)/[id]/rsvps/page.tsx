import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CelebrationTabs } from '@/components/dashboard/CelebrationTabs';
import { RsvpsManager } from '@/components/dashboard/rsvps/RsvpsManager';
import { friendlyError } from '@/lib/errors';
import { deadlineLabel } from '@/lib/invitation';
import { rsvpAdminErrorMessage } from '@/lib/rsvp-admin';
import { getCelebration, getGuestDirectory, getRsvpsFirstPage, getRsvpStats } from '@/lib/server/data';
import styles from '@/app/dashboard/dashboard.module.css';

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const res = await getCelebration(id);
  return { title: res.ok ? `RSVPs · ${res.data.celebration.title}` : 'RSVPs' };
}

const EXPORT_PROBLEMS: Record<string, string> = {
  asleep: 'We couldn’t reach Risaina to make the file. The server may be waking up: please try Export CSV again in a minute.',
  missing: 'We couldn’t find this celebration to export. It may have been deleted.',
  failed: 'The export didn’t work this time. Please try again in a moment.',
};

/** Dashboard → RSVPs (stage 5): counts per event, every reply, recording answers, reminders and the CSV export. */
export default async function RsvpsPage({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const [res, stats, first, directory] = await Promise.all([
    getCelebration(id),
    getRsvpStats(id),
    getRsvpsFirstPage(id),
    getGuestDirectory(id),
  ]);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return (
      <div className="alert alert-error" role="alert">
        <p>{friendlyError(res.error, res.status)}</p>
        <p>
          <Link href={`/dashboard/${id}/rsvps`}>Try again</Link> · <Link href="/dashboard">Your celebrations</Link>
        </p>
      </div>
    );
  }
  const { celebration, events } = res.data;
  const exportProblem = typeof query.export === 'string' ? (EXPORT_PROBLEMS[query.export] ?? null) : null;
  const loadError = !stats.ok
    ? rsvpAdminErrorMessage(stats.error, stats.status, 'list')
    : !first.ok
      ? rsvpAdminErrorMessage(first.error, first.status, 'list')
      : !directory.ok
        ? rsvpAdminErrorMessage(directory.error, directory.status, 'list')
        : null;

  return (
    <div className="stack">
      <div>
        <Link className={styles.back} href="/dashboard">
          ← Your celebrations
        </Link>
        <div className={styles.pageHead} style={{ marginBottom: 0 }}>
          <div>
            <p className="overline">RSVPs</p>
            <h1>{celebration.title}</h1>
          </div>
        </div>
        <CelebrationTabs id={celebration.id} active="rsvps" />
      </div>

      {exportProblem ? (
        <div className="alert alert-error" role="alert">
          {exportProblem}
        </div>
      ) : null}

      {loadError || !stats.ok || !first.ok || !directory.ok ? (
        <div className="alert alert-error" role="alert">
          <p>{loadError}</p>
          <p>
            <Link href={`/dashboard/${id}/rsvps`}>Try again</Link>
          </p>
        </div>
      ) : (
        <RsvpsManager
          celebration={celebration}
          events={events.map((e) => ({
            id: e.id,
            slug: e.slug,
            title: e.title,
            rsvpOpen: e.rsvpOpen,
            deadlineLabel: deadlineLabel(e.rsvpDeadline, celebration.timeZone),
          }))}
          initialStats={stats.data}
          initialPage={first.data}
          directory={directory.data}
        />
      )}
    </div>
  );
}
