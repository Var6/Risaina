import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EventDetails } from '@/components/public/EventDetails';
import { PublicShell } from '@/components/public/PublicShell';
import { getPublicEvent } from '@/lib/public';
import { formatLongDate, formatTime } from '@/lib/time';

export const revalidate = 300;
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ slug: string; eventSlug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, eventSlug } = await params;
  const data = await getPublicEvent(slug, eventSlug);
  if (!data) return { title: 'Not found', robots: { index: false } };
  const { celebration, event } = data;
  const title = `${event.title} · ${celebration.partnerNames.a} & ${celebration.partnerNames.b}`;
  const description = `${formatLongDate(event.startsAt, celebration.timeZone)}, ${formatTime(event.startsAt, celebration.timeZone)}${
    event.venue.name ? ` · ${event.venue.name}` : ''
  }`;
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
      images: [{ url: '/assets/og-image.jpg', width: 1024, height: 500, alt: title }],
    },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function EventPublicPage({ params }: Props) {
  const { slug, eventSlug } = await params;
  const data = await getPublicEvent(slug, eventSlug);
  if (!data) notFound();
  const { celebration, event } = data;
  return (
    <PublicShell celebration={celebration} compact>
      <EventDetails event={event} timeZone={celebration.timeZone} headingLevel={1} />
      <p style={{ textAlign: 'center', margin: 0 }}>
        <Link className="btn btn-secondary" href={`/${celebration.slug}`}>
          See every celebration
        </Link>
      </p>
    </PublicShell>
  );
}
