import { giftsDetails, goalsQuery, goalsQuerySchema } from '@/lib/server/public-gifts';
import { forwardRsvp } from '@/lib/server/public-rsvp';

/**
 * Money gifts' live data (stages 7–8) → GET /public/c/:slug/gifts: the couple's UPI details (with a fresh signed
 * link to their QR picture) and the goals with their confirmed progress only. The page around it stays ISR; this
 * answer is never cached. A plain read with no token, so no Origin check.
 */
export async function GET(request: Request) {
  return forwardRsvp(request, {
    schema: goalsQuerySchema,
    input: goalsQuery,
    checkOrigin: false,
    details: giftsDetails,
    call: ({ slug }) => ({ path: `/public/c/${encodeURIComponent(slug)}/gifts`, method: 'GET' }),
  });
}
