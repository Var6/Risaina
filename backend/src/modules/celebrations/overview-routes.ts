import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import { ErrorEnvelope } from '../shared/schemas.js';
import type { GuestRouteHooks } from './guest-routes.js';
import { CelebrationOverview, OVERVIEW_RECENT_LIMIT } from './overview-schemas.js';
import { OverviewService } from './overview-service.js';
import { PERSONAL_CACHE_CONTROL } from './public-routes.js';
import { CelebrationParams } from './schemas.js';

/**
 * The couple's dashboard totals (stage 9), registered from celebrationRoutes. Access: CelebrationAccess
 * (owner or active-couple partner; anyone else 404). Never public: it names guests and sums pending money.
 */
export function registerOverviewRoutes(app: FastifyInstance, ctx: AppContext, hooks: GuestRouteHooks): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const service = new OverviewService(ctx);

  r.get(
    '/celebrations/:id/overview',
    {
      ...hooks.read,
      schema: {
        tags: ['Celebrations'],
        summary: "The couple's totals for a site: guests, replies, registry, money gifts and recent activity",
        description:
          'Owner or partner. One answer for the dashboard and the app: site status and the next event; guests ' +
          '(people = sum of partySizeMax, withLink, opened); RSVP counts across events (a guest counted once per ' +
          'event); registry and money totals (null when the section is off and unused); money.pendingCount is ' +
          '"N gifts waiting for you to confirm". recent: the newest ' +
          `${OVERVIEW_RECENT_LIMIT} RSVPs, reservations and pledges with the guest's name, couple-only. ` +
          'Cache-Control: private, no-store.',
        security: [{ bearerAuth: [] }],
        params: CelebrationParams,
        response: { 200: CelebrationOverview, 400: ErrorEnvelope, 401: ErrorEnvelope, 404: ErrorEnvelope },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return service.overview(req.user!.id, new ObjectId(req.params.id));
    },
  );
}
