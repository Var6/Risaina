import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CelebrationTabs } from '@/components/dashboard/CelebrationTabs';
import { PhotosManager } from '@/components/dashboard/photos/PhotosManager';
import { friendlyError } from '@/lib/errors';
import { mediaReadFrom, UNSUPPORTED_TEXT } from '@/lib/media-admin';
import { getCelebration, getMedia } from '@/lib/server/data';
import styles from '@/app/dashboard/dashboard.module.css';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const res = await getCelebration(id);
  return { title: res.ok ? `Photos · ${res.data.celebration.title}` : 'Photos' };
}

/**
 * Dashboard → Photos (stage 10): the cover, the gallery and the album links. On a server older than stage 10 the
 * media routes answer 404, and this tab says so instead of showing controls that can't work.
 */
export default async function PhotosPage({ params }: Props) {
  const { id } = await params;
  const [res, coverRes, galleryRes, linksRes] = await Promise.all([
    getCelebration(id),
    getMedia(id, 'cover'),
    getMedia(id, 'gallery'),
    getMedia(id, 'album_link'),
  ]);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return (
      <div className="alert alert-error" role="alert">
        <p>{friendlyError(res.error, res.status)}</p>
        <p>
          <Link href={`/dashboard/${id}/photos`}>Try again</Link> · <Link href="/dashboard">Your celebrations</Link>
        </p>
      </div>
    );
  }
  const { celebration } = res.data;
  const reads = [mediaReadFrom(coverRes), mediaReadFrom(galleryRes), mediaReadFrom(linksRes)];
  const unsupported = reads.some((r) => r.kind === 'unsupported');
  const failed = reads.find((r) => r.kind === 'error');
  const [cover, gallery, links] = reads.map((r) => (r.kind === 'ok' ? r.items : []));

  return (
    <div className="stack">
      <div>
        <Link className={styles.back} href="/dashboard">
          ← Your celebrations
        </Link>
        <div className={styles.pageHead} style={{ marginBottom: 0 }}>
          <div>
            <p className="overline">Photos</p>
            <h1>{celebration.title}</h1>
          </div>
        </div>
        <CelebrationTabs id={celebration.id} active="photos" />
      </div>

      {unsupported ? (
        <div className="alert alert-warning" role="status">
          {UNSUPPORTED_TEXT}
        </div>
      ) : failed && failed.kind === 'error' ? (
        <div className="alert alert-error" role="alert">
          <p>{failed.message}</p>
          <p>
            <Link href={`/dashboard/${id}/photos`}>Try again</Link>
          </p>
        </div>
      ) : (
        <PhotosManager
          celebrationId={celebration.id}
          slug={celebration.slug}
          published={celebration.status === 'published'}
          // The newest cover, should an older one still be listed.
          initialCover={cover.length > 0 ? cover[cover.length - 1] : null}
          initialGallery={gallery}
          initialAlbumLinks={links}
        />
      )}
    </div>
  );
}
