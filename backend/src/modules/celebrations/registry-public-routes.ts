import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { AppContext } from '../../app-context.js';
import { ErrorEnvelope } from '../shared/schemas.js';
import { PERSONAL_CACHE_CONTROL, PUBLIC_READS_PER_MIN, PUBLIC_RSVP_WRITES_PER_MIN } from './public-routes.js';
import {
  CancelBody,
  MAX_PER_GUEST_PER_ITEM,
  MyReservationsQuery,
  MyReservationsResponse,
  PublicRegistryResponse,
  PublicReservationResponse,
  ReserveBody,
  ReserveResponse,
} from './registry-schemas.js';
import { RegistryService } from './registry-service.js';
import { PublicCelebrationParams } from './schemas.js';

const TAG = 'Public';

/** Reserve and cancel submissions per IP and per route (the same budget as RSVP submissions). */
export const PUBLIC_REGISTRY_WRITES_PER_MIN = PUBLIC_RSVP_WRITES_PER_MIN;

const SITE_404 = 'when the site is unknown or not published, or the couple has the physical registry off';

/**
 * Public routes of the physical gift registry (stage 6), a plugin of their own next to
 * publicCelebrationRoutes. No account. Rate-limited per visitor IP (the X-Risaina-Client-IP rule). Every answer, errors
 * included, is `Cache-Control: private, no-store`: availability changes by the second and the
 * reservation answers are a guest's own. 404 unless the site is published and gifts.physical is on.
 */
export const publicRegistryRoutes: FastifyPluginAsync<AppContext> = async (app, ctx) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const service = new RegistryService(ctx);
  const readConfig = { rateLimit: { max: PUBLIC_READS_PER_MIN, timeWindow: 60_000 } };
  const writeConfig = { rateLimit: { max: PUBLIC_REGISTRY_WRITES_PER_MIN, timeWindow: 60_000 } };
  const noStore = async (_req: FastifyRequest, reply: FastifyReply, payload: unknown) => {
    reply.header('cache-control', PERSONAL_CACHE_CONTROL);
    return payload;
  };

  r.get(
    '/public/c/:slug/registry',
    {
      config: readConfig,
      onSend: noStore,
      schema: {
        tags: [TAG],
        summary: 'The gift registry of a published site: availability only',
        description:
          'Visible gifts in the couple’s order (hidden ones are left out). remaining is what is still ' +
          "needed; status is 'fully_reserved' when nothing is left, else 'available'. Never who reserved " +
          `or how many each guest took. 404 ${SITE_404}.`,
        params: PublicCelebrationParams,
        response: { 200: PublicRegistryResponse, 404: ErrorEnvelope, 429: ErrorEnvelope },
      },
    },
    async (req) => service.publicList(req.params.slug),
  );

  r.post(
    '/public/registry/reserve',
    {
      config: writeConfig,
      onSend: noStore,
      schema: {
        tags: [TAG],
        summary: 'Reserve a gift (or a few of a multi-quantity gift)',
        description:
          '201 { reservation, manageToken, responseToken }: keep manageToken (localStorage, per site) to ' +
          'cancel; the server keeps only its SHA-256. Who: token (personal link) is that guest; otherwise ' +
          'a responseToken of this site reuses its guest (shared with RSVP), and without one name and ' +
          'phone or email make a new guest (source public_rsvp, flagged when it looks like an existing ' +
          'guest) and a new responseToken comes back. A repeated idempotencyKey answers 200 with the first ' +
          'reservation, manageToken null and responseToken null, and holds nothing more. 409 ' +
          'not_enough_left (details.remaining) when too few are left; 409 limit_reached when the guest ' +
          `would hold more than ${MAX_PER_GUEST_PER_ITEM} of this gift (details.maxPerGuest, ` +
          'details.alreadyReserved). 404 for an unknown or hidden gift, a personal link that does not ' +
          `work (as GET /public/i/:token) or belongs to another site, and ${SITE_404}. Honeypot: a ` +
          'non-empty website gets a believable 201 and nothing is stored.',
        body: ReserveBody,
        response: {
          200: ReserveResponse,
          201: ReserveResponse,
          400: ErrorEnvelope,
          404: ErrorEnvelope,
          409: ErrorEnvelope,
          429: ErrorEnvelope,
        },
      },
    },
    async (req, reply) => {
      const { created, body } = await service.reserve(req.body);
      return reply.code(created ? 201 : 200).send(body);
    },
  );

  r.get(
    '/public/registry/mine',
    {
      config: readConfig,
      onSend: noStore,
      schema: {
        tags: [TAG],
        summary: 'The visitor’s own active reservations',
        description:
          'By the manage tokens this browser kept (comma-separated) and/or every active reservation of the ' +
          'personal-link guest (token) or the response-token guest (responseToken). Tokens that are ' +
          `unknown, malformed or of another site add nothing. 404 ${SITE_404}.`,
        querystring: MyReservationsQuery,
        response: { 200: MyReservationsResponse, 400: ErrorEnvelope, 404: ErrorEnvelope, 429: ErrorEnvelope },
      },
    },
    async (req) => service.mine(req.query),
  );

  r.post(
    '/public/registry/cancel',
    {
      config: writeConfig,
      onSend: noStore,
      schema: {
        tags: [TAG],
        summary: 'Cancel my reservation (with its manage token)',
        description:
          '200 { reservation } with status cancelled; the units are free again at once. Only while active: ' +
          '409 reservation_not_active (details.status) for one already cancelled or delivered. 404 for an ' +
          `unknown manage token, and ${SITE_404}.`,
        body: CancelBody,
        response: {
          200: PublicReservationResponse,
          400: ErrorEnvelope,
          404: ErrorEnvelope,
          409: ErrorEnvelope,
          429: ErrorEnvelope,
        },
      },
    },
    async (req) => service.cancelByGuest(req.body.manageToken),
  );
};
