import { forwardRsvp, mineSchema } from '@/lib/server/public-rsvp';

/**
 * "Have I replied?" for the public link → GET /public/rsvp/mine (stage 5). The browser POSTs the response token
 * in the body, so it never appears in this website's URLs or request logs; only the server-to-server call
 * carries it, as the API expects.
 */
export async function POST(request: Request) {
  return forwardRsvp(request, {
    schema: mineSchema,
    call: ({ slug, token }) => ({
      path: `/public/rsvp/mine?${new URLSearchParams({ slug, token }).toString()}`,
      method: 'GET',
    }),
  });
}
