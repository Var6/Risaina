import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import { ErrorEnvelope, NoContent } from '../shared/schemas.js';
import { GuestImportService } from './guest-import.js';
import type { GuestRouteHooks } from './guest-routes.js';
import { MAX_GUESTS_PER_CELEBRATION } from './guest-schemas.js';
import { PERSONAL_CACHE_CONTROL } from './public-routes.js';
import {
  ImportBody,
  ImportResponse,
  MAX_IMPORT_ROWS,
  OwnerRsvpBody,
  OwnerRsvpParams,
  RSVP_PAGE_MAX,
  RsvpIdParams,
  RsvpListQuery,
  RsvpListResponse,
  RsvpResponse,
  RsvpStatsResponse,
} from './rsvp-schemas.js';
import { RsvpService } from './rsvp-service.js';
import { CelebrationParams } from './schemas.js';

const TAG = 'Celebrations';

/**
 * Owner routes for RSVPs and the guest import (stage 5). Registered from celebrationRoutes so the
 * writes share its per-user write budget (RATE_LIMIT_CELEBRATION_WRITES_PER_MIN). Access:
 * CelebrationAccess (owner or active-couple partner; anyone else 404).
 */
export function registerRsvpRoutes(app: FastifyInstance, ctx: AppContext, hooks: GuestRouteHooks): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const service = new RsvpService(ctx);
  const importer = new GuestImportService(ctx);
  const security = [{ bearerAuth: [] }];
  const errs = { 400: ErrorEnvelope, 401: ErrorEnvelope, 404: ErrorEnvelope };
  const writeErrs = { ...errs, 429: ErrorEnvelope };

  r.get(
    '/celebrations/:id/rsvps',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'Every answer, newest first, with its guest (owner or partner)',
        description:
          `Pages of up to ${RSVP_PAGE_MAX} (default 100). Filter by eventId and/or status. Pass nextCursor ` +
          'as ?cursor= for the next page. guest.possibleDuplicateOf flags a public reply that looks like an ' +
          'existing guest (never merged).',
        security,
        params: CelebrationParams,
        querystring: RsvpListQuery,
        response: { 200: RsvpListResponse, ...errs },
      },
    },
    async (req) => service.list(req.user!.id, new ObjectId(req.params.id), req.query),
  );

  r.get(
    '/celebrations/:id/rsvps/stats',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'Counts per event (owner or partner)',
        description:
          'invitedGuests: guests whose eventIds include the event ([] = all). invitedPeople: the sum of ' +
          'their partySizeMax. responded = attending + declined + maybe (answers for the event). ' +
          'attendingPeople: the sum of partySize over attending answers. noReply: invited guests with no ' +
          'answer for the event.',
        security,
        params: CelebrationParams,
        response: { 200: RsvpStatsResponse, ...errs },
      },
    },
    async (req) => service.stats(req.user!.id, new ObjectId(req.params.id)),
  );

  r.get(
    '/celebrations/:id/rsvps/export.csv',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'Download the answers as CSV (owner or partner)',
        description:
          '200 text/csv; charset=utf-8, UTF-8 with a BOM, RFC 4180, Content-Disposition: attachment; ' +
          'filename="<slug>-rsvps.csv". One row per guest per event they are invited to (or answered): ' +
          'Guest, Household, Phone, Email, Added by, Possible duplicate of, Event, Reply ("No reply" when ' +
          'none), Guests, Gift, Message, Dietary needs, Replied via, Replied at (site time zone). Cells ' +
          "starting with = + - @, a tab or CR get a leading ' so spreadsheets never run them.",
        security,
        params: CelebrationParams,
        response: { ...errs },
      },
    },
    async (req, reply) => {
      const { filename, csv } = await service.exportCsv(req.user!.id, new ObjectId(req.params.id));
      return reply
        .type('text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="${filename}"`)
        .header('cache-control', PERSONAL_CACHE_CONTROL)
        .send(csv as never); // plain text, not one of the JSON response schemas
    },
  );

  r.put(
    '/celebrations/:id/guests/:guestId/rsvps/:eventId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Record an answer the couple got another way (phone, in person)',
        description:
          'Creates or replaces the guest’s answer for the event (via: personal). Not bound by rsvpOpen or ' +
          'the deadline. Only an event the guest is invited to (400), partySize ≥ 1 unless declined and at ' +
          'most the guest’s partySizeMax (400); declined is stored with partySize 0.',
        security,
        params: OwnerRsvpParams,
        body: OwnerRsvpBody,
        response: { 200: RsvpResponse, ...writeErrs },
      },
    },
    async (req) =>
      service.record(
        req.user!.id,
        new ObjectId(req.params.id),
        new ObjectId(req.params.guestId),
        new ObjectId(req.params.eventId),
        req.body,
      ),
  );

  r.delete(
    '/celebrations/:id/rsvps/:rsvpId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Delete an answer',
        security,
        params: RsvpIdParams,
        response: { 204: NoContent, ...writeErrs },
      },
    },
    async (req, reply) => {
      await service.delete(req.user!.id, new ObjectId(req.params.id), new ObjectId(req.params.rsvpId));
      return reply.code(204).send(null);
    },
  );

  r.post(
    '/celebrations/:id/guests/import',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Import guests from spreadsheet rows (dry run first)',
        description:
          `Up to ${MAX_IMPORT_ROWS} rows per call; the ${MAX_GUESTS_PER_CELEBRATION.toLocaleString('en-US')}-guest ` +
          'cap still applies (rows beyond it are skipped with a reason). events match an event slug or title, ' +
          'ignoring case; an unknown one skips the row. Duplicates (same normalised name and the same phone ' +
          '(last 10 digits) or email) of an existing guest or an earlier row are reported and skipped, never ' +
          'merged. dryRun: true writes nothing and reports exactly what a real run would do. source: import.',
        security,
        params: CelebrationParams,
        body: ImportBody,
        response: { 200: ImportResponse, ...writeErrs },
      },
    },
    async (req) => importer.import(req.user!.id, new ObjectId(req.params.id), req.body),
  );
}
