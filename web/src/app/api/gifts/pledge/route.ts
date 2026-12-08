import { giftsDetails, pledgeSchema } from '@/lib/server/public-gifts';
import { forwardRsvp } from '@/lib/server/public-rsvp';

/**
 * "I've sent it" → POST /public/gifts/pledge (stages 7–8): records that the guest says they paid the couple's UPI.
 * Risaina never sees the money; the pledge waits for the couple to confirm it. A repeat with the same
 * idempotencyKey gets the original pledge back (200). Tokens travel only in the body.
 */
export async function POST(request: Request) {
  return forwardRsvp(request, {
    schema: pledgeSchema,
    details: giftsDetails,
    call: (body) => ({ path: '/public/gifts/pledge', method: 'POST', body }),
  });
}
