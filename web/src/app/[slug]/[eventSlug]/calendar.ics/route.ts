import { buildIcs, icsFileName } from '@/lib/calendar';
import { calendarEventFor } from '@/lib/invitation';
import { getPublicEvent } from '@/lib/public';
import { siteUrl } from '@/lib/site';

// Cached like the event page (and expired with it when the couple saves).
export const revalidate = 300;

/** "Add to calendar": one event as an .ics file, times in UTC. */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string; eventSlug: string }> }) {
  const { slug, eventSlug } = await params;
  const data = await getPublicEvent(slug, eventSlug);
  if (!data) {
    return new Response('This invitation isn’t available.', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const ics = buildIcs(calendarEventFor(data.celebration, data.event, siteUrl()));
  return new Response(ics, {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': `attachment; filename="${icsFileName(data.event.slug)}"`,
      'x-robots-tag': 'noindex',
    },
  });
}
