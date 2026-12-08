import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { buildInvitationView } from '@/lib/invitation';
import { photosPath } from '@/lib/media';
import { getPublicCelebration } from '@/lib/public';
import { coupleNames } from '@/lib/share';
import { siteUrl } from '@/lib/site';
import { Invitation } from '@/templates';

// ISR, like the site page; the couple's changes expire it at once (updateTag in the media actions).
export const revalidate = 300;
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPublicCelebration(slug);
  if (!data) return { title: 'Invitation not available', robots: { index: false } };
  const couple = coupleNames(data.celebration.partnerNames);
  const title = `Photos · ${couple}`;
  return {
    title: { absolute: title },
    description: `Photos from ${couple}.`,
    alternates: { canonical: photosPath(data.celebration.slug) },
    robots: { index: false, follow: false },
    openGraph: { type: 'website', url: photosPath(data.celebration.slug), title, siteName: 'Risaina' },
  };
}

/** /{slug}/photos: every photo of the gallery, and the album links (stage 10), in the celebration's own template. */
export default async function PhotosPage({ params }: Props) {
  const { slug } = await params;
  const data = await getPublicCelebration(slug);
  if (!data) notFound();
  const view = buildInvitationView({ ...data, siteUrl: siteUrl(), mode: 'photos' });
  return <Invitation view={view} />;
}
