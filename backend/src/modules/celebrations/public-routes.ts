import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { AppContext } from '../../app-context.js';
import type { CelebrationDoc } from '../../db/types.js';
import { errors } from '../../lib/errors.js';
import { ErrorEnvelope } from '../shared/schemas.js';
import { toPublicCelebrationDto, toPublicEventDto } from './dto.js';
import { PersonalInvitationResponse, PersonalLinkParams } from './guest-schemas.js';
import { GuestService } from './guest-service.js';
import { loadPublicSiteMedia } from './public-media.js';
import { CelebrationRepo } from './repo.js';
import {
  MyRsvpQuery,
  MyRsvpResponse,
  PersonalRsvpBody,
  PersonalRsvpResponse,
  PublicRsvpBody,
  PublicRsvpResponse,
} from './rsvp-schemas.js';
import { RsvpService } from './rsvp-service.js';
import {
  PublicCelebrationParams,
  PublicCelebrationResponse,
  PublicEventParams,
  PublicEventResponse,
} from './schemas.js';
import { isValidSlug } from './slugs.js';

const TAG = 'Public';

/** Guest pages are cached by the website (ISR) and CDNs; a change shows within minutes. */
export const PUBLIC_CACHE_CONTROL = 'public, max-age=60, s-maxage=300';
/** A guest's personal page names them: never cached anywhere. */
export const PERSONAL_CACHE_CONTROL = 'private, no-store';
/** Per IP and per route, on top of the global per-IP limit. */
export const PUBLIC_READS_PER_MIN = 120;
/** RSVP submissions per IP and per route (the website forwards the guest's IP; see client-ip.ts). */
export const PUBLIC_RSVP_WRITES_PER_MIN = 30;

/**
 * Pages anyone can read, without an account: only published celebrations, and only guest-safe
 * fields (no ids, owner or version). Anything else, including drafts and archived ones, is 404.
 */
export const publicCelebrationRoutes: FastifyPluginAsync<AppContext> = async (app, ctx) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const repo = new CelebrationRepo(ctx.db);
  const guests = new GuestService(ctx);
  const rsvps = new RsvpService(ctx);
  const config = { rateLimit: { max: PUBLIC_READS_PER_MIN, timeWindow: 60_000 } };
  const writeConfig = { rateLimit: { max: PUBLIC_RSVP_WRITES_PER_MIN, timeWindow: 60_000 } };
  // RSVP routes name a guest: never cached anywhere, on every answer (400s, 404s and 429s included).
  const noStore = async (_req: FastifyRequest, reply: FastifyReply, payload: unknown) => {
    reply.header('cache-control', PERSONAL_CACHE_CONTROL);
    return payload;
  };

  const published = async (slug: string): Promise<CelebrationDoc> => {
    const celebration = isValidSlug(slug) ? await repo.findBySlug(slug) : null;
    if (celebration?.status !== 'published') throw errors.notFound('Celebration');
    return celebration;
  };

  r.get(
    '/public/c/:slug',
    {
      config,
      schema: {
        tags: [TAG],
        summary: 'A published celebration and its events (guest-safe fields only)',
        description:
          'Stage 10: cover, gallery and albumLinks, and each event’s invitation. Uploads carry 7-day signed ' +
          'URLs; an external picture whose link check is broken, not_image or blocked is left out (the cover ' +
          'falls back to the template). Cache-Control: public, max-age=60, s-maxage=300.',
        params: PublicCelebrationParams,
        response: { 200: PublicCelebrationResponse, 404: ErrorEnvelope, 429: ErrorEnvelope },
      },
    },
    async (req, reply) => {
      const celebration = await published(req.params.slug);
      const [events, media] = await Promise.all([
        repo.listEvents(celebration._id),
        loadPublicSiteMedia(ctx, celebration),
      ]);
      reply.header('cache-control', PUBLIC_CACHE_CONTROL);
      return {
        celebration: toPublicCelebrationDto(celebration),
        events: events.map((e) => toPublicEventDto(e, media.invitationFor(e))),
        cover: media.cover,
        gallery: media.gallery,
        albumLinks: media.albumLinks,
      };
    },
  );

  r.get(
    '/public/i/:token',
    {
      config,
      schema: {
        tags: [TAG],
        summary: "A guest's personal invitation (personal link; guest-safe fields only)",
        description:
          '404 when the token is unknown, removed or replaced, when the celebration is not published, or ' +
          'when personal links are off. Records the open (openedAt the first time, lastOpenedAt, ' +
          "openCount). Only the guest's events, and responses: the guest's own answers (stage 5). Never " +
          'cached (Cache-Control: private, no-store).',
        params: PersonalLinkParams,
        response: { 200: PersonalInvitationResponse, 404: ErrorEnvelope, 429: ErrorEnvelope },
      },
    },
    async (req, reply) => {
      // Personal: never stored by the website's cache, a CDN or the browser (404s included).
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return guests.openPersonalLink(req.params.token);
    },
  );

  r.post(
    '/public/rsvp/personal',
    {
      config: writeConfig,
      onSend: noStore,
      schema: {
        tags: [TAG],
        summary: 'Reply from a personal link (one answer per guest per event)',
        description:
          '200 { responses }: the guest’s answers after the write, in the site’s event order. A resubmission ' +
          'replaces the answer for that event. 404 exactly when GET /public/i/:token is 404. Each eventSlug ' +
          'must be one of the guest’s events, at most once (400); partySize ≥ 1 unless declined (stored as 0) ' +
          'and at most the guest’s partySizeMax (400). 409 rsvp_closed (details.eventSlug, details.eventSlugs) ' +
          'when an event has rsvpOpen off or its rsvpDeadline has passed; nothing is stored then. Honeypot: ' +
          'a non-empty website gets a normal-looking 200 and nothing is stored. Rate-limited per IP.',
        body: PersonalRsvpBody,
        response: {
          200: PersonalRsvpResponse,
          400: ErrorEnvelope,
          404: ErrorEnvelope,
          409: ErrorEnvelope,
          429: ErrorEnvelope,
        },
      },
    },
    async (req) => rsvps.submitPersonal(req.body),
  );

  r.post(
    '/public/rsvp',
    {
      config: writeConfig,
      onSend: noStore,
      schema: {
        tags: [TAG],
        summary: 'Reply from the public site (no personal link)',
        description:
          '201 { responseToken, responses }. The first reply makes a guest (source public_rsvp) and returns a ' +
          '32-character responseToken (the server keeps only its SHA-256): keep it in localStorage and send ' +
          'it back to change the reply. A known token of this site updates that guest’s answers; an unknown ' +
          'one starts a new reply. Phone or email is required. partySize ≤ 10 per answer. A reply that ' +
          'matches an existing guest (same normalised name and phone or email) is flagged for the couple, ' +
          'never merged. 404 when the site is not published. 409 rsvp_closed as for personal replies. ' +
          'Honeypot: a non-empty website gets a normal-looking 201 and nothing is stored.',
        body: PublicRsvpBody,
        response: {
          201: PublicRsvpResponse,
          400: ErrorEnvelope,
          404: ErrorEnvelope,
          409: ErrorEnvelope,
          429: ErrorEnvelope,
        },
      },
    },
    async (req, reply) => reply.code(201).send(await rsvps.submitPublic(req.body)),
  );

  r.get(
    '/public/rsvp/mine',
    {
      config,
      onSend: noStore,
      schema: {
        tags: [TAG],
        summary: 'The reply a browser made on the public site (by its response token)',
        description:
          '{ guest: { name }, responses } for "You replied: …" with Change. 404 when the site is not ' +
          'published or the token is unknown or belongs to another site.',
        querystring: MyRsvpQuery,
        response: { 200: MyRsvpResponse, 400: ErrorEnvelope, 404: ErrorEnvelope, 429: ErrorEnvelope },
      },
    },
    async (req) => rsvps.mine(req.query.slug, req.query.token),
  );

  r.get(
    '/public/c/:slug/:eventSlug',
    {
      config,
      schema: {
        tags: [TAG],
        summary: 'One event of a published celebration (guest-safe fields only)',
        params: PublicEventParams,
        response: { 200: PublicEventResponse, 404: ErrorEnvelope, 429: ErrorEnvelope },
      },
    },
    async (req, reply) => {
      const celebration = await published(req.params.slug);
      const event = isValidSlug(req.params.eventSlug)
        ? await repo.findEventBySlug(celebration._id, req.params.eventSlug)
        : null;
      if (!event) throw errors.notFound('Event');
      const media = await loadPublicSiteMedia(ctx, celebration);
      reply.header('cache-control', PUBLIC_CACHE_CONTROL);
      return {
        celebration: toPublicCelebrationDto(celebration),
        event: toPublicEventDto(event, media.invitationFor(event)),
        cover: media.cover,
        gallery: media.gallery,
        albumLinks: media.albumLinks,
      };
    },
  );
};
