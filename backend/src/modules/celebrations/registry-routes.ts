import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import { ErrorEnvelope, NoContent } from '../shared/schemas.js';
import type { GuestRouteHooks } from './guest-routes.js';
import {
  CreateItemBody,
  DeleteItemQuery,
  ItemListResponse,
  ItemParams,
  ItemResponse,
  MAX_ITEM_QUANTITY,
  MAX_REGISTRY_ITEMS,
  PatchItemBody,
  PatchReservationBody,
  RESERVATION_PAGE_MAX,
  RegistrySummaryResponse,
  ReorderItemsBody,
  ReservationListQuery,
  ReservationListResponse,
  ReservationParams,
  ReservationResponse,
} from './registry-schemas.js';
import { RegistryService } from './registry-service.js';
import { CelebrationParams } from './schemas.js';

const TAG = 'Celebrations';

/**
 * Owner routes of the physical gift registry (stage 6). Registered from celebrationRoutes so the
 * writes share its per-user write budget. Access: CelebrationAccess (owner or active-couple partner;
 * anyone else 404).
 */
export function registerRegistryRoutes(app: FastifyInstance, ctx: AppContext, hooks: GuestRouteHooks): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const service = new RegistryService(ctx);
  const security = [{ bearerAuth: [] }];
  const errs = { 400: ErrorEnvelope, 401: ErrorEnvelope, 404: ErrorEnvelope };
  const writeErrs = { ...errs, 429: ErrorEnvelope };

  r.get(
    '/celebrations/:id/registry/items',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'Every gift in the registry, hidden ones included, in order (owner or partner)',
        description:
          'remaining (quantityRequired − quantityReserved, never below 0) and fullyReserved are derived, ' +
          'never stored. quantityReserved counts active and delivered reservations.',
        security,
        params: CelebrationParams,
        response: { 200: ItemListResponse, ...errs },
      },
    },
    async (req) => service.listItems(req.user!.id, new ObjectId(req.params.id)),
  );

  r.post(
    '/celebrations/:id/registry/items',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Add a gift',
        description:
          `quantityRequired 1–${MAX_ITEM_QUANTITY} (default 1). imageUrl and productUrl are https:// links, ` +
          'never downloaded. pricePaise is whole paise, 0 to 10,00,00,000. The gift goes last. More than ' +
          `${MAX_REGISTRY_ITEMS} gifts: 409 limit_reached.`,
        security,
        params: CelebrationParams,
        body: CreateItemBody,
        response: { 201: ItemResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req, reply) =>
      reply.code(201).send(await service.createItem(req.user!.id, new ObjectId(req.params.id), req.body)),
  );

  r.post(
    '/celebrations/:id/registry/items/reorder',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Reorder the gifts: every gift id exactly once',
        description: 'Each gift’s order becomes its index. Does not change version.',
        security,
        params: CelebrationParams,
        body: ReorderItemsBody,
        response: { 200: ItemListResponse, ...writeErrs },
      },
    },
    async (req) => service.reorder(req.user!.id, new ObjectId(req.params.id), req.body.itemIds),
  );

  r.patch(
    '/celebrations/:id/registry/items/:itemId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Change a gift (partial)',
        description:
          'Nullable fields take null (or blank) to clear them. quantityRequired below quantityReserved: ' +
          '409 below_reserved with details.quantityReserved. A stale expectedVersion: 409 version_conflict ' +
          'with details.item. status hidden takes it off the public list (its reservations stay).',
        security,
        params: ItemParams,
        body: PatchItemBody,
        response: { 200: ItemResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req) =>
      service.updateItem(
        req.user!.id,
        new ObjectId(req.params.id),
        new ObjectId(req.params.itemId),
        req.body,
      ),
  );

  r.delete(
    '/celebrations/:id/registry/items/:itemId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Delete a gift and its reservations',
        description:
          'With active reservations: 409 has_reservations (details.activeReservations, ' +
          'details.activeQuantity) unless ?force=true, which cancels them (cancelledBy couple) and removes ' +
          'them with the gift, in one transaction.',
        security,
        params: ItemParams,
        querystring: DeleteItemQuery,
        response: { 204: NoContent, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req, reply) => {
      await service.deleteItem(
        req.user!.id,
        new ObjectId(req.params.id),
        new ObjectId(req.params.itemId),
        req.query.force === 'true',
      );
      return reply.code(204).send(null);
    },
  );

  r.get(
    '/celebrations/:id/registry/reservations',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'Every reservation, newest first, with its gift and guest (owner or partner)',
        description:
          `Pages of up to ${RESERVATION_PAGE_MAX} (default 100). Filter by itemId and/or status (active | ` +
          'cancelled | delivered). Pass nextCursor as ?cursor= for the next page. guest is null when the ' +
          'couple has deleted the guest since.',
        security,
        params: CelebrationParams,
        querystring: ReservationListQuery,
        response: { 200: ReservationListResponse, ...errs },
      },
    },
    async (req) => service.listReservations(req.user!.id, new ObjectId(req.params.id), req.query),
  );

  r.patch(
    '/celebrations/:id/registry/reservations/:reservationId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Mark a reservation delivered, or cancel it',
        description:
          'Only an active reservation (409 reservation_not_active with details.status otherwise). ' +
          'delivered adds its quantity to the gift’s quantityDelivered (reserved stays); cancelled ' +
          '(cancelledBy couple) frees its units. The counter moves in the same transaction.',
        security,
        params: ReservationParams,
        body: PatchReservationBody,
        response: { 200: ReservationResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req) =>
      service.setReservationStatus(
        req.user!.id,
        new ObjectId(req.params.id),
        new ObjectId(req.params.reservationId),
        req.body.status,
      ),
  );

  r.get(
    '/celebrations/:id/registry/summary',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'Registry totals (owner or partner)',
        security,
        params: CelebrationParams,
        response: { 200: RegistrySummaryResponse, ...errs },
      },
    },
    async (req) => service.summary(req.user!.id, new ObjectId(req.params.id)),
  );
}
