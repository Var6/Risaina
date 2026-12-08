import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { AppContext } from '../../app-context.js';
import { parseId } from '../../lib/ids.js';
import { PERSONAL_CACHE_CONTROL } from '../celebrations/public-routes.js';
import { ErrorEnvelope, IdParams, NoContent } from '../shared/schemas.js';
import {
  AcceptBody,
  AcceptResponse,
  CreateInvitationBody,
  CurrentInvitation,
  InvitationCreated,
  InvitationPreview,
  PreviewQuery,
} from './schemas.js';
import { InvitationService } from './service.js';

const TAG = 'Pairing';

/** Per IP, on top of the global limit: the join page's preview (stage 2 contract). */
export const INVITATION_PREVIEWS_PER_MIN = 20;

export const invitationRoutes: FastifyPluginAsync<AppContext> = async (app, ctx) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const service = new InvitationService(ctx);
  const auth = { preValidation: [app.authenticate] };

  r.post(
    '/invitations',
    {
      ...auth,
      config: { rateLimit: { max: 20, timeWindow: 60 * 60 * 1000 } },
      schema: {
        tags: [TAG],
        summary: 'Create an invitation code (shown once); creates a pending couple if none',
        security: [{ bearerAuth: [] }],
        body: CreateInvitationBody,
        response: { 201: InvitationCreated, 401: ErrorEnvelope, 409: ErrorEnvelope },
      },
    },
    async (req, reply) => {
      const invitation = await service.create(req.user!.id);
      return reply.code(201).send({ invitation });
    },
  );

  r.get(
    '/invitations/current',
    {
      ...auth,
      schema: {
        tags: [TAG],
        summary: 'Current open invitation (without the code)',
        security: [{ bearerAuth: [] }],
        response: { 200: CurrentInvitation, 401: ErrorEnvelope },
      },
    },
    async (req) => ({ invitation: await service.current(req.user!.id) }),
  );

  r.delete(
    '/invitations/:id',
    {
      ...auth,
      schema: {
        tags: [TAG],
        summary: 'Revoke an invitation',
        security: [{ bearerAuth: [] }],
        params: IdParams,
        response: { 204: NoContent, 401: ErrorEnvelope, 404: ErrorEnvelope },
      },
    },
    async (req, reply) => {
      await service.revoke(req.user!.id, parseId(req.params.id, 'Invitation'));
      return reply.code(204).send(null);
    },
  );

  r.post(
    '/invitations/accept',
    {
      ...auth,
      schema: {
        tags: [TAG],
        summary: 'Accept an invitation code and activate the couple',
        description:
          '5 attempts per 15 minutes per user+IP. 410 invitation_expired, 409 invitation_used / already_paired.',
        security: [{ bearerAuth: [] }],
        body: AcceptBody,
        response: {
          200: AcceptResponse,
          401: ErrorEnvelope,
          404: ErrorEnvelope,
          409: ErrorEnvelope,
          410: ErrorEnvelope,
          429: ErrorEnvelope,
        },
      },
    },
    async (req) => service.accept(req.user!.id, req.ip, req.body.code),
  );
  r.get(
    '/public/invitations/preview',
    {
      config: { rateLimit: { max: INVITATION_PREVIEWS_PER_MIN, timeWindow: 60_000 } },
      // It names the inviter: never stored by the website's cache, a CDN or the browser, on every
      // answer (404s and 429s included), like every personal public answer (stage 9 audit).
      onSend: async (_req, reply, payload) => {
        reply.header('cache-control', PERSONAL_CACHE_CONTROL);
        return payload;
      },
      schema: {
        tags: [TAG, 'Public'],
        summary: "Who sent an invitation code (the inviter's display name), for the website's join page",
        description:
          'No account. 200 only for an open, unexpired code whose inviter is still unpaired; expired, used, ' +
          'revoked and unknown codes are all 404 not_found. The code is normalised like accept. 20 per minute per IP.',
        querystring: PreviewQuery,
        response: { 200: InvitationPreview, 404: ErrorEnvelope, 429: ErrorEnvelope },
      },
    },
    async (req) => service.preview(req.query.code),
  );
};
