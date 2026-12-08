import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CelebrationTabs } from '@/components/dashboard/CelebrationTabs';
import { RegistryManager } from '@/components/dashboard/registry/RegistryManager';
import { friendlyError } from '@/lib/errors';
import { normalizeSummary, registryAdminErrorMessage } from '@/lib/registry-admin';
import { mediaReadFrom } from '@/lib/media-admin';
import { getCelebration, getMedia, getRegistryItems, getRegistrySummary } from '@/lib/server/data';
import { siteUrl } from '@/lib/site';
import styles from '@/app/dashboard/dashboard.module.css';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const res = await getCelebration(id);
  return { title: res.ok ? `Registry · ${res.data.celebration.title}` : 'Registry' };
}

/** Dashboard → Registry (stage 6): the gift registry switch, totals, gifts and their reservations. */
export default async function RegistryTabPage({ params }: Props) {
  const { id } = await params;
  const [res, items, summary, pictures] = await Promise.all([
    getCelebration(id),
    getRegistryItems(id),
    getRegistrySummary(id),
    // Stage 10: the gifts' uploaded pictures (an older server answers 404: no upload button).
    getMedia(id, 'registry'),
  ]);
  const picturesRead = mediaReadFrom(pictures);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return (
      <div className="alert alert-error" role="alert">
        <p>{friendlyError(res.error, res.status)}</p>
        <p>
          <Link href={`/dashboard/${id}/registry`}>Try again</Link> · <Link href="/dashboard">Your celebrations</Link>
        </p>
      </div>
    );
  }
  const { celebration } = res.data;

  return (
    <div className="stack">
      <div>
        <Link className={styles.back} href="/dashboard">
          ← Your celebrations
        </Link>
        <div className={styles.pageHead} style={{ marginBottom: 0 }}>
          <div>
            <p className="overline">Gift registry</p>
            <h1>{celebration.title}</h1>
          </div>
        </div>
        <CelebrationTabs id={celebration.id} active="registry" />
      </div>

      {!items.ok ? (
        <div className="alert alert-error" role="alert">
          <p>{registryAdminErrorMessage(items.error, items.status, 'list')}</p>
          <p>
            <Link href={`/dashboard/${id}/registry`}>Try again</Link>
          </p>
        </div>
      ) : (
        <RegistryManager
          celebration={celebration}
          initialItems={items.data.items ?? []}
          // The totals are worked out from the items too; the API's answer is used when it is there.
          initialSummary={summary.ok ? normalizeSummary(summary.data) : null}
          siteUrl={siteUrl()}
          initialPictures={picturesRead.kind === 'ok' ? picturesRead.items : null}
        />
      )}
    </div>
  );
}
