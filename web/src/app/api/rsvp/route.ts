import { forwardRsvp, publicRsvpSchema } from '@/lib/server/public-rsvp';

/** A reply from the public site or an event page → POST /public/rsvp (stage 5). */
export async function POST(request: Request) {
  return forwardRsvp(request, {
    schema: publicRsvpSchema,
    call: (body) => ({ path: '/public/rsvp', method: 'POST', body }),
  });
}
