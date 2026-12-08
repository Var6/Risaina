import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { siteUrl } from '@/lib/site';
import { ComingSoonPreview } from '@/templates/previews';
import { comingSoonManifest, comingSoonTemplates } from '@/templates/registry';
import { sampleInvitationView } from '@/templates/sample';
import styles from './templates.module.css';

// One page per "Coming soon" design, built once with the sample couple: the same for everyone, so it is cached.
// Any other id is a 404.
export const dynamicParams = false;
export function generateStaticParams() {
  return comingSoonTemplates().map((m) => ({ id: m.id }));
}

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const manifest = comingSoonManifest(id);
  return {
    title: manifest ? `${manifest.name} design (coming soon)` : 'Design not found',
    description: manifest?.description,
    robots: { index: false, follow: false },
  };
}

/**
 * /templates/[id] (stage 11): a premium design's preview with a made-up couple, never a real site's data. Public,
 * so the Design tab's "Preview" button can open it in a new tab. Couples can't pick these designs yet.
 */
export default async function TemplatePreviewPage({ params }: Props) {
  const { id } = await params;
  const manifest = comingSoonManifest(id);
  if (!manifest) notFound();
  const view = sampleInvitationView(manifest.id, siteUrl());
  return (
    <>
      <div className={styles.banner} role="region" aria-label="Design preview">
        <p className={styles.bannerText}>
          <strong>Coming soon:</strong> you can’t pick this design yet. This is a sample with made-up names.
        </p>
        <p className={styles.bannerLinks}>
          <Link href="/dashboard">Your celebrations</Link>
        </p>
      </div>
      <ComingSoonPreview templateId={manifest.id} view={view} />
    </>
  );
}
