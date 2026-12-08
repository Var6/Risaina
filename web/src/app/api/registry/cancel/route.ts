import { cancelSchema, registryDetails } from '@/lib/server/public-registry';
import { forwardRsvp } from '@/lib/server/public-rsvp';

/** "Cancel my reservation" → POST /public/registry/cancel (stage 6), with the manage token in the body. */
export async function POST(request: Request) {
  return forwardRsvp(request, {
    schema: cancelSchema,
    details: registryDetails,
    call: (body) => ({ path: '/public/registry/cancel', method: 'POST', body }),
  });
}
