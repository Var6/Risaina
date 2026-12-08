import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { AppContext } from '../../app-context.js';
import { ErrorEnvelope } from '../shared/schemas.js';
import {
  MyPledgesQuery,
  MyPledgesResponse,
  PledgeBody,
  PledgeCreatedResponse,
  PublicGiftsResponse,
  PublicPledgeResponse,
  WithdrawBody,
} from './gift-schemas.js';
import { GiftService } from './gift-service.js';
import { PERSONAL_CACHE_CONTROL, PUBLIC_READS_PER_MIN, PUBLIC_RSVP_WRITES_PER_MIN } from './public-routes.js';
import { PublicCelebrationParams } from './schemas.js';

const TAG = 'Public';

/** Pledge and withdraw submissions per IP and per route (the same budget as RSVP and the registry). */
export const PUBLIC_GIFT_WRITES_PER_MIN = PUBLIC_RSVP_WRITES_PER_MIN;

const SITE_404 =
  'when the site is unknown or not published, or the couple has money gifts off (or no UPI ID or QR)';

/**
 * Public routes of money gifts by UPI (stages 7–8), a plugin of their own. No account. Rate-limited
 * per visitor IP. Every answer, errors included, is `Cache-Control: private, no-store`. 404 unless the
 * site is published and gifts.money is on.
 *
 * Risaina never handles the money: guests pay the couple's own UPI and record a pledge here, which
 * stays 'pending' until the couple confirms it. Answers never carry other guests' names, amounts,
 * messages, references, pledge counts or pending sums (decision D6).
 */
export const publicGiftRoutes: FastifyPluginAsync<AppContext> = async (app, ctx) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const service = new GiftService(ctx);
  const readConfig = { rateLimit: { max: PUBLIC_READS_PER_MIN, timeWindow: 60_000 } };
  const writeConfig = { rateLimit: { max: PUBLIC_GIFT_WRITES_PER_MIN, timeWindow: 60_000 } };
  const noStore = async (_req: FastifyRequest, reply: FastifyReply, payload: unknown) => {
    reply.header('cache-control', PERSONAL_CACHE_CONTROL);
    return payload;
  };

  r.get(
    '/public/c/:slug/gifts',
    {
      config: readConfig,
      onSend: noStore,
      schema: {
        tags: [TAG],
        summary: 'Money gifts of a published site: where to pay, and goal progress only',
        description:
          'upi: the couple’s own UPI ID, payee name and a 7-day signed URL of their QR (each null when not ' +
          'set). goals: active and closed goals in order (hidden ones left out); closed: true takes no new ' +
          'pledges. progress follows the goal’s progressDisplay and counts only pledges the couple marked ' +
          `received. Never pledge counts, names, amounts or pending sums. 404 ${SITE_404}.`,
        params: PublicCelebrationParams,
        response: { 200: PublicGiftsResponse, 404: ErrorEnvelope, 429: ErrorEnvelope },
      },
    },
    async (req) => service.publicGifts(req.params.slug),
  );

  r.post(
    '/public/gifts/pledge',
    {
      config: writeConfig,
      onSend: noStore,
      schema: {
        tags: [TAG],
        summary: 'Record a money gift sent to the couple’s UPI (a pledge, pending until they confirm)',
        description:
          '201 { pledge, manageToken, responseToken }: the pledge is always pending; only the couple marks it ' +
          'received. Keep manageToken (localStorage, per site) to see the status and withdraw; the server ' +
          'keeps only its SHA-256. Who: token (personal link) is that guest; otherwise a responseToken of this ' +
          'site reuses its guest (shared with RSVP and the registry), and without one name and phone or email ' +
          'make a new guest and a new responseToken comes back. A repeated idempotencyKey answers 200 with the ' +
          'first pledge, manageToken null and responseToken null, and records nothing more. 409 goal_closed ' +
          'for a closed goal. 404 for an unknown or hidden goal, a personal link that does not work or belongs ' +
          `to another site, and ${SITE_404}. Honeypot: a non-empty website gets a believable 201 and nothing ` +
          'is stored.',
        body: PledgeBody,
        response: {
          200: PledgeCreatedResponse,
          201: PledgeCreatedResponse,
          400: ErrorEnvelope,
          404: ErrorEnvelope,
          409: ErrorEnvelope,
          429: ErrorEnvelope,
        },
      },
    },
    async (req, reply) => {
      const { created, body } = await service.pledge(req.body);
      return reply.code(created ? 201 : 200).send(body);
    },
  );

  r.get(
    '/public/gifts/mine',
    {
      config: readConfig,
      onSend: noStore,
      schema: {
        tags: [TAG],
        summary: 'The visitor’s own pledges, every status',
        description:
          'By the manage tokens this browser kept (comma-separated) and/or every pledge of the personal-link ' +
          'guest (token) or the response-token guest (responseToken), oldest first, so "Received by the ' +
          'couple" can show. Tokens that are unknown, malformed or of another site add nothing. ' +
          `404 ${SITE_404}.`,
        querystring: MyPledgesQuery,
        response: { 200: MyPledgesResponse, 400: ErrorEnvelope, 404: ErrorEnvelope, 429: ErrorEnvelope },
      },
    },
    async (req) => service.mine(req.query),
  );

  r.post(
    '/public/gifts/withdraw',
    {
      config: writeConfig,
      onSend: noStore,
      schema: {
        tags: [TAG],
        summary: 'Withdraw my pledge (with its manage token), only while pending',
        description:
          '200 { pledge } with status withdrawn (final). Only while pending: 409 pledge_not_pending ' +
          `(details.status) once the couple confirmed or rejected it. 404 for an unknown manage token and ${SITE_404}.`,
        body: WithdrawBody,
        response: {
          200: PublicPledgeResponse,
          400: ErrorEnvelope,
          404: ErrorEnvelope,
          409: ErrorEnvelope,
          429: ErrorEnvelope,
        },
      },
    },
    async (req) => service.withdraw(req.body.manageToken),
  );
};
