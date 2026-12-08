import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CelebrationTabs } from '@/components/dashboard/CelebrationTabs';
import { MoneyGiftsManager } from '@/components/dashboard/gifts/MoneyGiftsManager';
import { friendlyError } from '@/lib/errors';
import { giftsAdminErrorMessage, goalsFrom, normalizeGiftSummary, normalizePledgePage, qrUrlFrom } from '@/lib/gifts-admin';
import { mediaReadFrom } from '@/lib/media-admin';
import { getCelebration, getGiftGoals, getGiftSummary, getMedia, getPledgesFirstPage, getUpiQr } from '@/lib/server/data';
import { siteUrl } from '@/lib/site';
import styles from '@/app/dashboard/dashboard.module.css';

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const res = await getCelebration(id);
  return { title: res.ok ? `Money gifts · ${res.data.celebration.title}` : 'Money gifts' };
}

const EXPORT_PROBLEMS: Record<string, string> = {
  asleep: 'We couldn’t reach Risaina to make the file. The server may be waking up: please try Export CSV again in a minute.',
  missing: 'We couldn’t find this celebration to export. It may have been deleted.',
  failed: 'The export didn’t work this time. Please try again in a moment.',
};

/** Dashboard → Money gifts (stages 7–8): the switch, the couple's UPI, totals, goals and the gifts guests recorded. */
export default async function MoneyGiftsPage({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const [res, goals, summary, pledges, qr, pictures] = await Promise.all([
    getCelebration(id),
    getGiftGoals(id),
    getGiftSummary(id),
    getPledgesFirstPage(id),
    getUpiQr(id),
    // Stage 10: the goals' uploaded pictures (an older server answers 404: no upload button).
    getMedia(id, 'goal'),
  ]);
  const picturesRead = mediaReadFrom(pictures);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return (
      <div className="alert alert-error" role="alert">
        <p>{friendlyError(res.error, res.status)}</p>
        <p>
          <Link href={`/dashboard/${id}/gifts`}>Try again</Link> · <Link href="/dashboard">Your celebrations</Link>
        </p>
      </div>
    );
  }
  // The owner's celebration carries the QR's id; its signed preview link comes from GET …/upi-qr.
  const { celebration: loaded } = res.data;
  const celebration = loaded.upi ? { ...loaded, upi: { ...loaded.upi, qrUrl: qr.ok ? qrUrlFrom(qr.data) : null } } : loaded;
  const exportProblem = typeof query.export === 'string' ? (EXPORT_PROBLEMS[query.export] ?? null) : null;

  return (
    <div className="stack">
      <div>
        <Link className={styles.back} href="/dashboard">
          ← Your celebrations
        </Link>
        <div className={styles.pageHead} style={{ marginBottom: 0 }}>
          <div>
            <p className="overline">Money gifts</p>
            <h1>{celebration.title}</h1>
          </div>
        </div>
        <CelebrationTabs id={celebration.id} active="gifts" />
      </div>

      {exportProblem ? (
        <div className="alert alert-error" role="alert">
          {exportProblem}
        </div>
      ) : null}

      {!goals.ok ? (
        <div className="alert alert-error" role="alert">
          <p>{giftsAdminErrorMessage(goals.error, goals.status, 'goals')}</p>
          <p>
            <Link href={`/dashboard/${id}/gifts`}>Try again</Link>
          </p>
        </div>
      ) : (
        <MoneyGiftsManager
          celebration={celebration}
          initialGoals={goalsFrom(goals.data)}
          initialSummary={summary.ok ? normalizeGiftSummary(summary.data) : null}
          initialPledges={pledges.ok ? normalizePledgePage(pledges.data) : { items: [], nextCursor: null }}
          pledgesError={pledges.ok ? null : giftsAdminErrorMessage(pledges.error, pledges.status, 'pledges')}
          siteUrl={siteUrl()}
          initialPictures={picturesRead.kind === 'ok' ? picturesRead.items : null}
        />
      )}
    </div>
  );
}
