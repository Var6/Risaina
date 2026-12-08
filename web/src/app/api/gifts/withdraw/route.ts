import { giftsDetails, withdrawSchema } from '@/lib/server/public-gifts';
import { forwardRsvp } from '@/lib/server/public-rsvp';

/** "Withdraw" → POST /public/gifts/withdraw (stages 7–8), only while the pledge waits for the couple. */
export async function POST(request: Request) {
  return forwardRsvp(request, {
    schema: withdrawSchema,
    details: giftsDetails,
    call: (body) => ({ path: '/public/gifts/withdraw', method: 'POST', body }),
  });
}
