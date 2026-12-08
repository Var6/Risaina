import { minePath, registryDetails, registryMineSchema } from '@/lib/server/public-registry';
import { forwardRsvp } from '@/lib/server/public-rsvp';

/**
 * "Your reservations" → GET /public/registry/mine (stage 6). The browser POSTs its manage tokens and its personal
 * or response token in the body, so they never appear in this website's URLs or request logs; only the
 * server-to-server call carries them, as the API expects.
 */
export async function POST(request: Request) {
  return forwardRsvp(request, {
    schema: registryMineSchema,
    details: registryDetails,
    call: (body) => ({ path: minePath(body), method: 'GET' }),
  });
}
