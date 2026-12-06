import { fallbackCard, invitationCard, OG_SIZE } from '@/components/public/og-card';
import { mainEvent } from '@/lib/invitation';
import { getPublicCelebration } from '@/lib/public';
import { coupleNames } from '@/lib/share';
import { formatLongDate } from '@/lib/time';

export const revalidate = 300;
export const alt = 'Wedding invitation';
export const size = OG_SIZE;
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await getPublicCelebration(slug).catch(() => null);
  if (!data) return fallbackCard();
  const { celebration, events } = data;
  const main = mainEvent(events);
  return invitationCard({
    over: 'You’re invited',
    names: coupleNames(celebration.partnerNames),
    line1: main ? formatLongDate(main.startsAt, celebration.timeZone) : null,
    line2: main && events.length > 1 ? `${main.title} and ${events.length - 1} more` : (main?.venue.name ?? null),
  });
}
