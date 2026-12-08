import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CelebrationTabs } from '@/components/dashboard/CelebrationTabs';
import { DesignForm } from '@/components/dashboard/design/DesignForm';
import { friendlyError } from '@/lib/errors';
import { buildPreviewView } from '@/lib/preview';
import { getCelebration } from '@/lib/server/data';
import { siteUrl } from '@/lib/site';
import styles from '@/app/dashboard/dashboard.module.css';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const res = await getCelebration(id);
  return { title: res.ok ? `Design · ${res.data.celebration.title}` : 'Design' };
}

/** Dashboard → Design (stage 4): the template, its settings and a live preview. */
export default async function DesignPage({ params }: Props) {
  const { id } = await params;
  const res = await getCelebration(id);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return (
      <div className="alert alert-error" role="alert">
        <p>{friendlyError(res.error, res.status)}</p>
        <p>
          <Link href={`/dashboard/${id}/design`}>Try again</Link> · <Link href="/dashboard">Your celebrations</Link>
        </p>
      </div>
    );
  }
  const { celebration, events } = res.data;
  const view = buildPreviewView(celebration, events, siteUrl());

  return (
    <div className="stack">
      <div>
        <Link className={styles.back} href="/dashboard">
          ← Your celebrations
        </Link>
        <div className={styles.pageHead} style={{ marginBottom: 0 }}>
          <div>
            <p className="overline">Design</p>
            <h1>{celebration.title}</h1>
          </div>
        </div>
        <CelebrationTabs id={celebration.id} active="design" />
      </div>
      <DesignForm celebration={celebration} view={view} />
    </div>
  );
}
