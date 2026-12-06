import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { AppContext } from '../../app-context.js';
import type { CelebrationDoc } from '../../db/types.js';
import { errors } from '../../lib/errors.js';
import { ErrorEnvelope } from '../shared/schemas.js';
import { toPublicCelebrationDto, toPublicEventDto } from './dto.js';
import { PersonalInvitationResponse, PersonalLinkParams } from './guest-schemas.js';
import { GuestService } from './guest-service.js';
import { CelebrationRepo } from './repo.js';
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

/**
 * Pages anyone can read, without an account: only published celebrations, and only guest-safe
 * fields (no ids, owner or version). Anything else, including drafts and archived ones, is 404.
 */
export const publicCelebrationRoutes: FastifyPluginAsync<AppContext> = async (app, ctx) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const repo = new CelebrationRepo(ctx.db);
  const guests = new GuestService(ctx);
  const config = { rateLimit: { max: PUBLIC_READS_PER_MIN, timeWindow: 60_000 } };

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
        params: PublicCelebrationParams,
        response: { 200: PublicCelebrationResponse, 404: ErrorEnvelope, 429: ErrorEnvelope },
      },
    },
    async (req, reply) => {
      const celebration = await published(req.params.slug);
      const events = await repo.listEvents(celebration._id);
      reply.header('cache-control', PUBLIC_CACHE_CONTROL);
      return { celebration: toPublicCelebrationDto(celebration), events: events.map(toPublicEventDto) };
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
          "openCount). Only the guest's events. Never cached (Cache-Control: private, no-store).",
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
      reply.header('cache-control', PUBLIC_CACHE_CONTROL);
      return { celebration: toPublicCelebrationDto(celebration), event: toPublicEventDto(event) };
    },
  );
};
