import { giftsDetails, giftsMinePath, giftsMineSchema } from '@/lib/server/public-gifts';
import { forwardRsvp } from '@/lib/server/public-rsvp';

/**
 * "Your gifts" → GET /public/gifts/mine (stages 7–8). The browser POSTs its manage tokens and its personal or
 * response token in the body, so they never appear in this website's URLs or logs.
 */
export async function POST(request: Request) {
  return forwardRsvp(request, {
    schema: giftsMineSchema,
    details: giftsDetails,
    call: (body) => ({ path: giftsMinePath(body), method: 'GET' }),
  });
}
