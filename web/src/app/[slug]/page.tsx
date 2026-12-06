import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { buildInvitationView, mainEvent } from '@/lib/invitation';
import { getPublicCelebration } from '@/lib/public';
import { coupleNames } from '@/lib/share';
import { siteUrl } from '@/lib/site';
import { formatLongDate } from '@/lib/time';
import { Invitation } from '@/templates';

// ISR: rendered on the first visit, then served from the cache and refreshed at most every 5 minutes
// (and right away when the couple saves, via revalidatePath in the dashboard actions).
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
  const { celebration, events } = data;
  const couple = coupleNames(celebration.partnerNames);
  const main = mainEvent(events);
  const description = main
    ? `${couple} invite you to celebrate with them. ${main.title} · ${formatLongDate(main.startsAt, celebration.timeZone)}${
        events.length > 1 ? ` and ${events.length - 1} more` : ''
      }`
    : `${couple} invite you to celebrate with them.`;
  // No `images` here: the opengraph-image file next to this page draws the card (names and date).
  return {
    title: { absolute: celebration.title },
    description,
    alternates: { canonical: `/${celebration.slug}` },
    // Couples share these links privately; keep them out of search engines.
    robots: { index: false, follow: false },
    openGraph: {
      type: 'website',
      url: `/${celebration.slug}`,
      title: celebration.title,
      description,
      siteName: 'Risaina',
    },
    twitter: { card: 'summary_large_image', title: celebration.title, description },
  };
}

export default async function CelebrationPublicPage({ params }: Props) {
  const { slug } = await params;
  const data = await getPublicCelebration(slug);
  if (!data) notFound();
  const view = buildInvitationView({ ...data, siteUrl: siteUrl(), mode: 'site' });
  return <Invitation view={view} />;
}
