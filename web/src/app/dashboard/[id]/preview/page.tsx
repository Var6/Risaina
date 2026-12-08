import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { friendlyError } from '@/lib/errors';
import { buildPreviewView, previewAccess } from '@/lib/preview';
import { mediaReadFrom, type OwnerMedia, previewMediaFrom } from '@/lib/media-admin';
import { getCelebration, getMedia } from '@/lib/server/data';
import { siteUrl } from '@/lib/site';
import { Invitation } from '@/templates';
import styles from './preview.module.css';

// The owner's data, per request: never cached, never indexed. Outside the dashboard's layout (no header or
// footer) so it looks the way guests will see it.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Preview',
  robots: { index: false, follow: false, nocache: true },
};

type Props = { params: Promise<{ id: string }> };

/**
 * /dashboard/[id]/preview (stage 4): the whole invitation from the owner routes, for drafts and published
 * sites alike. Only the owner and the owner's partner: the API answers anyone else 404, and so do we.
 */
export default async function PreviewPage({ params }: Props) {
  const { id } = await params;
  // Stage 10: the photos as guests will see them (an older server answers 404: the preview shows none).
  const [res, coverRes, galleryRes, linksRes] = await Promise.all([
    getCelebration(id),
    getMedia(id, 'cover'),
    getMedia(id, 'gallery'),
    getMedia(id, 'album_link'),
  ]);
  const access = previewAccess(res);
  if (access === 'not_found') notFound();
  if (!res.ok) {
    return (
      <div className={styles.problem}>
        <main id="main" className="narrow">
          <h1>Preview</h1>
          <p role="alert">{friendlyError(res.error, res.status)}</p>
          <p>
            <Link className="btn btn-primary" href={`/dashboard/${id}/preview`} prefetch={false}>
              Try again
            </Link>{' '}
            <Link className="btn btn-ghost" href={`/dashboard/${id}`}>
              Back to the dashboard
            </Link>
          </p>
        </main>
      </div>
    );
  }

  const { celebration, events } = res.data;
  const published = celebration.status === 'published';
  const items = (r: Parameters<typeof mediaReadFrom>[0]): OwnerMedia[] => {
    const read = mediaReadFrom(r);
    return read.kind === 'ok' ? read.items : [];
  };
  const view = buildPreviewView(celebration, events, siteUrl(), previewMediaFrom(items(coverRes), items(galleryRes), items(linksRes)));

  return (
    <>
      <div className={styles.banner} role="region" aria-label="Preview">
        <p className={styles.bannerText}>
          <strong>Preview:</strong>{' '}
          {published
            ? 'this is your published site. Guests see saved changes within a few minutes.'
            : 'guests can’t see this until you publish.'}
        </p>
        <p className={styles.bannerLinks}>
          <Link href={`/dashboard/${celebration.id}/design`}>Design</Link>
          <Link href={`/dashboard/${celebration.id}`}>Back to the dashboard</Link>
        </p>
      </div>
      <Invitation view={view} />
    </>
  );
}
