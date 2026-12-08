import { itemsQuery, itemsQuerySchema, registryDetails } from '@/lib/server/public-registry';
import { forwardRsvp } from '@/lib/server/public-rsvp';

/**
 * The registry's items, live (stage 6) → GET /public/c/:slug/registry. The page around it stays ISR; this answer
 * is never cached, because availability changes with every reservation. A plain read with no token: browsers
 * send no Origin on same-origin GETs, so there's no Origin check here.
 */
export async function GET(request: Request) {
  return forwardRsvp(request, {
    schema: itemsQuerySchema,
    input: itemsQuery,
    checkOrigin: false,
    details: registryDetails,
    call: ({ slug }) => ({ path: `/public/c/${encodeURIComponent(slug)}/registry`, method: 'GET' }),
  });
}
