import type { FastifyInstance, preHandlerAsyncHookHandler, preValidationAsyncHookHandler } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import { ErrorEnvelope, NoContent } from '../shared/schemas.js';
import {
  CreateGuestBody,
  GUEST_PAGE_MAX,
  GuestListQuery,
  GuestListResponse,
  GuestParams,
  GuestResponse,
  MAX_GUESTS_PER_CELEBRATION,
  PatchGuestBody,
  PersonalLinkResponse,
} from './guest-schemas.js';
import { GuestService } from './guest-service.js';
import { CelebrationParams } from './schemas.js';

const TAG = 'Celebrations';

export interface GuestRouteHooks {
  read: { preValidation: preValidationAsyncHookHandler[] };
  /** The celebrations write hooks: guest writes share the per-user celebration write budget. */
  write: { preValidation: preValidationAsyncHookHandler[]; preHandler: preHandlerAsyncHookHandler[] };
}

/**
 * Owner routes for the guest list and personal links (stage 3). Registered from celebrationRoutes
 * so they share its write rate limiter (RATE_LIMIT_CELEBRATION_WRITES_PER_MIN).
 */
export function registerGuestRoutes(app: FastifyInstance, ctx: AppContext, hooks: GuestRouteHooks): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const service = new GuestService(ctx);
  const security = [{ bearerAuth: [] }];
  const errs = { 400: ErrorEnvelope, 401: ErrorEnvelope, 404: ErrorEnvelope };
  const writeErrs = { ...errs, 429: ErrorEnvelope };

  r.get(
    '/celebrations/:id/guests',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'The guest list, by name (owner or partner)',
        description:
          `Pages of up to ${GUEST_PAGE_MAX} (default 100), sorted by name ignoring case. Pass nextCursor as ` +
          '?cursor= for the next page. A guest never carries its link token: hasLink says whether one exists.',
        security,
        params: CelebrationParams,
        querystring: GuestListQuery,
        response: { 200: GuestListResponse, ...errs },
      },
    },
    async (req) => service.list(req.user!.id, new ObjectId(req.params.id), req.query),
  );

  r.post(
    '/celebrations/:id/guests',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Add a guest',
        description:
          `eventIds must be events of this celebration ([] = all events). More than ${MAX_GUESTS_PER_CELEBRATION} ` +
          'guests: 409 limit_reached.',
        security,
        params: CelebrationParams,
        body: CreateGuestBody,
        response: { 201: GuestResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req, reply) =>
      reply.code(201).send(await service.create(req.user!.id, new ObjectId(req.params.id), req.body)),
  );

  r.patch(
    '/celebrations/:id/guests/:guestId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Change a guest (partial)',
        description:
          'eventIds replaces the whole list. Nullable fields take null (or blank) to clear them. A stale ' +
          'expectedVersion: 409 version_conflict with details.guest.',
        security,
        params: GuestParams,
        body: PatchGuestBody,
        response: { 200: GuestResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req) =>
      service.update(req.user!.id, new ObjectId(req.params.id), new ObjectId(req.params.guestId), req.body),
  );

  r.delete(
    '/celebrations/:id/guests/:guestId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Delete a guest (their personal link stops working)',
        security,
        params: GuestParams,
        response: { 204: NoContent, ...writeErrs },
      },
    },
    async (req, reply) => {
      await service.delete(req.user!.id, new ObjectId(req.params.id), new ObjectId(req.params.guestId));
      return reply.code(204).send(null);
    },
  );

  r.post(
    '/celebrations/:id/guests/:guestId/link',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: "Create or replace the guest's personal link",
        description:
          'Body {} (or none). A new link replaces any old one, which stops working at once. The token is ' +
          'shown only in this response (the server keeps its SHA-256). url = PUBLIC_SITE_URL/i/{token}. ' +
          'The link opens only while the celebration is published and personalLinks is on.',
        security,
        params: GuestParams,
        response: { 201: PersonalLinkResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req, reply) =>
      reply
        .code(201)
        .send(
          await service.createLink(
            req.user!.id,
            new ObjectId(req.params.id),
            new ObjectId(req.params.guestId),
          ),
        ),
  );

  r.delete(
    '/celebrations/:id/guests/:guestId/link',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: "Remove the guest's personal link (it stops working)",
        security,
        params: GuestParams,
        response: { 204: NoContent, ...writeErrs },
      },
    },
    async (req, reply) => {
      await service.removeLink(req.user!.id, new ObjectId(req.params.id), new ObjectId(req.params.guestId));
      return reply.code(204).send(null);
    },
  );
}
