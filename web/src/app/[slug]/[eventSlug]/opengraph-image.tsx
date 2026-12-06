import { fallbackCard, invitationCard, OG_SIZE } from '@/components/public/og-card';
import { getPublicEvent } from '@/lib/public';
import { coupleNames } from '@/lib/share';
import { formatLongDate, formatTime } from '@/lib/time';

export const revalidate = 300;
export const alt = 'Wedding invitation';
export const size = OG_SIZE;
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ slug: string; eventSlug: string }> }) {
  const { slug, eventSlug } = await params;
  const data = await getPublicEvent(slug, eventSlug).catch(() => null);
  if (!data) return fallbackCard();
  const { celebration, event } = data;
  return invitationCard({
    over: event.title,
    names: coupleNames(celebration.partnerNames),
    line1: formatLongDate(event.startsAt, celebration.timeZone),
    line2: [formatTime(event.startsAt, celebration.timeZone), event.venue.name].filter(Boolean).join(' · '),
  });
}
