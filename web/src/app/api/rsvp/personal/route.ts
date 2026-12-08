import { forwardRsvp, personalRsvpSchema } from '@/lib/server/public-rsvp';

/** A reply from a personal link → POST /public/rsvp/personal (stage 5). The token is in the body, never the URL. */
export async function POST(request: Request) {
  return forwardRsvp(request, {
    schema: personalRsvpSchema,
    call: (body) => ({ path: '/public/rsvp/personal', method: 'POST', body }),
  });
}
