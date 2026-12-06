import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { buildInvitationView } from '@/lib/invitation';
import { getPublicEvent } from '@/lib/public';
import { coupleNames } from '@/lib/share';
import { siteUrl } from '@/lib/site';
import { formatLongDate, formatTime } from '@/lib/time';
import { Invitation } from '@/templates';

export const revalidate = 300;
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ slug: string; eventSlug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, eventSlug } = await params;
  const data = await getPublicEvent(slug, eventSlug);
  if (!data) return { title: 'Invitation not available', robots: { index: false } };
  const { celebration, event } = data;
  const title = `${event.title} · ${coupleNames(celebration.partnerNames)}`;
  const description = `${formatLongDate(event.startsAt, celebration.timeZone)}, ${formatTime(event.startsAt, celebration.timeZone)}${
    event.venue.name ? ` · ${event.venue.name}` : ''
  }`;
  // No `images` here: the opengraph-image file next to this page draws the card.
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: `/${celebration.slug}/${event.slug}` },
    robots: { index: false, follow: false },
    openGraph: {
      type: 'website',
      url: `/${celebration.slug}/${event.slug}`,
      title,
      description,
      siteName: 'Risaina',
    },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function EventPublicPage({ params }: Props) {
  const { slug, eventSlug } = await params;
  const data = await getPublicEvent(slug, eventSlug);
  if (!data) notFound();
  const view = buildInvitationView({
    celebration: data.celebration,
    events: [data.event],
    siteUrl: siteUrl(),
    mode: 'event',
  });
  return <Invitation view={view} />;
}
