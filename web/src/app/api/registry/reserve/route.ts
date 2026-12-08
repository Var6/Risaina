import { registryDetails, reserveSchema } from '@/lib/server/public-registry';
import { forwardRsvp } from '@/lib/server/public-rsvp';

/**
 * "I'll get this" → POST /public/registry/reserve (stage 6). A personal link's token or a response token travels
 * only in the body. A repeat with the same idempotencyKey gets the original reservation back (200).
 */
export async function POST(request: Request) {
  return forwardRsvp(request, {
    schema: reserveSchema,
    details: registryDetails,
    call: (body) => ({ path: '/public/registry/reserve', method: 'POST', body }),
  });
}
