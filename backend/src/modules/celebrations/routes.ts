import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import { errors } from '../../lib/errors.js';
import { ErrorEnvelope, NoContent } from '../shared/schemas.js';
import { registerGiftRoutes } from './gift-routes.js';
import { registerGuestRoutes } from './guest-routes.js';
import { registerMediaRoutes } from './media-routes.js';
import { registerOverviewRoutes } from './overview-routes.js';
import { registerRegistryRoutes } from './registry-routes.js';
import { registerRsvpRoutes } from './rsvp-routes.js';
import {
  CelebrationDetailResponse,
  CelebrationListResponse,
  CelebrationParams,
  CelebrationResponse,
  CreateCelebrationBody,
  CreateEventBody,
  EventListResponse,
  EventParams,
  EventResponse,
  MAX_CELEBRATIONS_PER_OWNER,
  MAX_EVENTS_PER_CELEBRATION,
  PatchCelebrationBody,
  PatchEventBody,
  ReorderEventsBody,
  SlugAvailableQuery,
  SlugAvailableResponse,
  TemplateListResponse,
} from './schemas.js';
import { CelebrationService } from './service.js';
import { templateList } from './templates.js';

const TAG = 'Celebrations';

/**
 * Signed-in routes of the events and registry module (stage 1: celebrations and their events).
 * `authenticate` only: a couple is not required. Access: CelebrationAccess (owner, or the owner's
 * active-couple partner; anyone else 404).
 */
export const celebrationRoutes: FastifyPluginAsync<AppContext> = async (app, ctx) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const service = new CelebrationService(ctx);
  const security = [{ bearerAuth: [] }];
  const errs = { 401: ErrorEnvelope, 404: ErrorEnvelope };

  // One per-user budget for every write below, keyed after authentication (as lists and calendar do).
  const writeLimiter = app.createRateLimit({
    max: ctx.env.rateLimit.celebrationWritesPerMinute,
    timeWindow: 60_000,
    keyGenerator: (req) => `celebrations:${req.user?.id ?? req.ip}`,
  });
  const limitWrites = async (req: FastifyRequest) => {
    const res = await writeLimiter(req);
    if (!res.isAllowed && res.isExceeded) {
      throw errors.rateLimited(res.ttlInSeconds, 'Too many changes; slow down');
    }
  };
  const read = { preValidation: [app.authenticate] };
  const write = { preValidation: [app.authenticate], preHandler: [limitWrites] };
  const writeErrs = { ...errs, 400: ErrorEnvelope, 429: ErrorEnvelope };

  // Guests and personal links (stage 3): same access rule, same per-user write budget.
  registerGuestRoutes(app, ctx, { read, write });
  // RSVPs and the guest import (stage 5): same access rule, same per-user write budget.
  registerRsvpRoutes(app, ctx, { read, write });
  // The gift registry (stage 6): same access rule, same per-user write budget.
  registerRegistryRoutes(app, ctx, { read, write });
  // Money gifts by UPI (stages 7–8): same access rule, same per-user write budget.
  registerGiftRoutes(app, ctx, { read, write });
  // The couple's dashboard totals (stage 9): same access rule.
  registerOverviewRoutes(app, ctx, { read, write });
  // Photos, invitations and link checks (stage 10): same access rule, same per-user write budget.
  registerMediaRoutes(app, ctx, { read, write });

  r.get(
    '/celebrations',
    {
      ...read,
      schema: {
        tags: [TAG],
        summary: "My celebrations and my active partner's, newest first",
        security,
        response: { 200: CelebrationListResponse, 401: ErrorEnvelope },
      },
    },
    async (req) => service.list(req.user!.id),
  );

  r.get(
    '/templates',
    {
      ...read,
      schema: {
        tags: [TAG],
        summary: 'The site templates this server knows, and which can be selected',
        description:
          'Premium templates are listed with selectable: false and comingSoon: true. templateId on create ' +
          'and PATCH accepts only selectable ones: a premium one is 409 template_coming_soon.',
        security,
        response: { 200: TemplateListResponse, 401: ErrorEnvelope },
      },
    },
    async () => templateList(),
  );

  r.get(
    '/celebrations/slug-available',
    {
      ...read,
      schema: {
        tags: [TAG],
        summary: 'Is this site address free?',
        description:
          '400 when the slug does not match the pattern; available: false (with a suggestion) when it is ' +
          'taken or reserved.',
        security,
        querystring: SlugAvailableQuery,
        response: { 200: SlugAvailableResponse, 400: ErrorEnvelope, 401: ErrorEnvelope },
      },
    },
    async (req) => service.slugAvailable(req.query.slug),
  );

  r.post(
    '/celebrations',
    {
      ...write,
      schema: {
        tags: [TAG],
        summary: 'Create a celebration (a draft site); the caller becomes its owner',
        description:
          'Without a slug, one is derived from the partner names (aanya-kabir, aanya-kabir-2, …). A taken or ' +
          `reserved slug: 409 slug_taken with details.suggestion. More than ${MAX_CELEBRATIONS_PER_OWNER} per ` +
          'owner: 409 limit_reached. templateId (default classic): a premium "Coming soon" template is ' +
          '409 template_coming_soon.',
        security,
        body: CreateCelebrationBody,
        response: { 201: CelebrationResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req, reply) => reply.code(201).send(await service.create(req.user!.id, req.body)),
  );

  r.get(
    '/celebrations/:id',
    {
      ...read,
      schema: {
        tags: [TAG],
        summary: 'A celebration with its events (by order, then startsAt)',
        security,
        params: CelebrationParams,
        response: { 200: CelebrationDetailResponse, 400: ErrorEnvelope, ...errs },
      },
    },
    async (req) => service.get(req.user!.id, new ObjectId(req.params.id)),
  );

  r.patch(
    '/celebrations/:id',
    {
      ...write,
      schema: {
        tags: [TAG],
        summary: 'Change a celebration (partial); owner or partner',
        description:
          'Nested objects (partnerNames, presence, gifts) merge: fields left out keep their value. The slug ' +
          'can change only while not published (409 slug_locked). templateSettings is checked against ' +
          "the effective template's known keys (classic: accent, headingStyle, showCountdown, showSchedule); " +
          'a wrong value is 400 validation_failed with details[].path such as /templateSettings/accent, and ' +
          'unknown keys are kept. A premium "Coming soon" templateId: 409 template_coming_soon, nothing ' +
          'stored. A stale expectedVersion: 409 version_conflict with details.celebration.',
        security,
        params: CelebrationParams,
        body: PatchCelebrationBody,
        response: { 200: CelebrationResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req) => service.update(req.user!.id, new ObjectId(req.params.id), req.body),
  );

  r.post(
    '/celebrations/:id/publish',
    {
      ...write,
      schema: {
        tags: [TAG],
        summary: 'Publish: the public pages go live',
        description:
          'Needs at least one event (422 no_events). publishedAt is set by the first publish only.',
        security,
        params: CelebrationParams,
        response: { 200: CelebrationResponse, 422: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req) => service.publish(req.user!.id, new ObjectId(req.params.id)),
  );

  r.post(
    '/celebrations/:id/unpublish',
    {
      ...write,
      schema: {
        tags: [TAG],
        summary: 'Back to draft: the public pages answer 404',
        security,
        params: CelebrationParams,
        response: { 200: CelebrationResponse, ...writeErrs },
      },
    },
    async (req) => service.unpublish(req.user!.id, new ObjectId(req.params.id)),
  );

  r.delete(
    '/celebrations/:id',
    {
      ...write,
      schema: {
        tags: [TAG],
        summary: 'Delete a celebration and its events (owner only; the partner gets 403)',
        security,
        params: CelebrationParams,
        response: { 204: NoContent, 403: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req, reply) => {
      await service.delete(req.user!.id, new ObjectId(req.params.id));
      return reply.code(204).send(null);
    },
  );

  r.post(
    '/celebrations/:id/events',
    {
      ...write,
      schema: {
        tags: [TAG],
        summary: 'Add an event (haldi, wedding, reception, …)',
        description:
          'Without a slug, one is derived from the kind (haldi, wedding-2, …). A taken slug: 409 slug_taken ' +
          `with details.suggestion. More than ${MAX_EVENTS_PER_CELEBRATION} events: 409 limit_reached.`,
        security,
        params: CelebrationParams,
        body: CreateEventBody,
        response: { 201: EventResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req, reply) =>
      reply.code(201).send(await service.createEvent(req.user!.id, new ObjectId(req.params.id), req.body)),
  );

  r.put(
    '/celebrations/:id/events/order',
    {
      ...write,
      schema: {
        tags: [TAG],
        summary: 'Reorder the events: every event id exactly once',
        security,
        params: CelebrationParams,
        body: ReorderEventsBody,
        response: { 200: EventListResponse, ...writeErrs },
      },
    },
    async (req) => service.reorderEvents(req.user!.id, new ObjectId(req.params.id), req.body.ids),
  );

  r.patch(
    '/celebrations/:id/events/:eventId',
    {
      ...write,
      schema: {
        tags: [TAG],
        summary: 'Change an event (partial)',
        description:
          'venue merges (fields left out keep their value); schedule replaces the whole list. A stale ' +
          'expectedVersion: 409 version_conflict with details.event.',
        security,
        params: EventParams,
        body: PatchEventBody,
        response: { 200: EventResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req) =>
      service.updateEvent(
        req.user!.id,
        new ObjectId(req.params.id),
        new ObjectId(req.params.eventId),
        req.body,
      ),
  );

  r.delete(
    '/celebrations/:id/events/:eventId',
    {
      ...write,
      schema: {
        tags: [TAG],
        summary: 'Delete an event',
        security,
        params: EventParams,
        response: { 204: NoContent, ...writeErrs },
      },
    },
    async (req, reply) => {
      await service.deleteEvent(req.user!.id, new ObjectId(req.params.id), new ObjectId(req.params.eventId));
      return reply.code(204).send(null);
    },
  );
};
