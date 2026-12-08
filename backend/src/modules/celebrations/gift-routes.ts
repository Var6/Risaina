import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import { ErrorEnvelope, NoContent } from '../shared/schemas.js';
import {
  CreateGoalBody,
  GiftSummaryResponse,
  GoalListResponse,
  GoalParams,
  GoalResponse,
  MAX_GIFT_GOALS,
  PatchGoalBody,
  PatchPledgeBody,
  PLEDGE_PAGE_MAX,
  PledgeListQuery,
  PledgeListResponse,
  PledgeParams,
  PledgeResponse,
  ReorderGoalsBody,
  UPI_QR_MAX_BYTES,
  UpiQrCompleteBody,
  UpiQrGetResponse,
  UpiQrResponse,
  UpiQrUploadBody,
  UpiQrUploadResponse,
} from './gift-schemas.js';
import { GiftService } from './gift-service.js';
import type { GuestRouteHooks } from './guest-routes.js';
import { PERSONAL_CACHE_CONTROL } from './public-routes.js';
import { CelebrationParams } from './schemas.js';
import { UpiQrService } from './upi-qr-service.js';

const TAG = 'Celebrations';

/**
 * Owner routes of money gifts by UPI (stages 7–8): the UPI QR, goals, pledges, summary and CSV.
 * Registered from celebrationRoutes so the writes share its per-user write budget. Access:
 * CelebrationAccess (owner or active-couple partner; anyone else 404). Risaina never processes money:
 * these routes manage records of what guests say they sent to the couple's own UPI.
 */
export function registerGiftRoutes(app: FastifyInstance, ctx: AppContext, hooks: GuestRouteHooks): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const service = new GiftService(ctx);
  const qr = new UpiQrService(ctx);
  const security = [{ bearerAuth: [] }];
  const errs = { 400: ErrorEnvelope, 401: ErrorEnvelope, 404: ErrorEnvelope };
  const writeErrs = { ...errs, 429: ErrorEnvelope };

  // --- UPI QR ----------------------------------------------------------------------------------------

  r.post(
    '/celebrations/:id/upi-qr/upload',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Start uploading the couple’s UPI QR image',
        description:
          'contentType image/png | image/jpeg | image/webp (others: 415 unsupported_media); size in bytes, ' +
          `at most ${UPI_QR_MAX_BYTES} (2 MB; more: 413 payload_too_large). PUT the file to uploadUrl with ` +
          'exactly the headers given, then call …/upi-qr/complete with the mediaId. Starting a new upload ' +
          'discards an earlier one that was never completed.',
        security,
        params: CelebrationParams,
        body: UpiQrUploadBody,
        response: { 201: UpiQrUploadResponse, 413: ErrorEnvelope, 415: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req, reply) =>
      reply.code(201).send(await qr.createUpload(req.user!.id, new ObjectId(req.params.id), req.body)),
  );

  r.post(
    '/celebrations/:id/upi-qr/complete',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Finish the QR upload: check it and make it the couple’s QR',
        description:
          'Checks that the object exists (409 media_not_ready when not yet uploaded), is at most 2 MB (413) ' +
          'and the declared size (400), and is really a PNG, JPEG or WebP of the declared type (415); a ' +
          'failed check discards the upload. Then upi.qrMediaId points at it (version +1) and the previous ' +
          'QR is deleted, row and object. qr.url is a signed GET URL for the preview.',
        security,
        params: CelebrationParams,
        body: UpiQrCompleteBody,
        response: {
          200: UpiQrResponse,
          409: ErrorEnvelope,
          413: ErrorEnvelope,
          415: ErrorEnvelope,
          ...writeErrs,
        },
      },
    },
    async (req) => qr.complete(req.user!.id, new ObjectId(req.params.id), new ObjectId(req.body.mediaId)),
  );

  r.get(
    '/celebrations/:id/upi-qr',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'The current UPI QR with a signed URL (owner or partner)',
        security,
        params: CelebrationParams,
        response: { 200: UpiQrGetResponse, ...errs },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return qr.current(req.user!.id, new ObjectId(req.params.id));
    },
  );

  r.delete(
    '/celebrations/:id/upi-qr',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Remove the UPI QR',
        description:
          'Deletes the QR (row and object) and clears upi.qrMediaId (version +1). With money gifts on and no ' +
          'UPI ID this would leave guests nowhere to pay: 409 upi_missing (add a UPI ID or turn money gifts ' +
          'off first). Without a QR it changes nothing.',
        security,
        params: CelebrationParams,
        response: { 200: UpiQrResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req) => qr.remove(req.user!.id, new ObjectId(req.params.id)),
  );

  // --- goals -----------------------------------------------------------------------------------------

  r.get(
    '/celebrations/:id/gifts/goals',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'Every money gift goal, hidden ones included, in order (owner or partner)',
        security,
        params: CelebrationParams,
        response: { 200: GoalListResponse, ...errs },
      },
    },
    async (req) => service.listGoals(req.user!.id, new ObjectId(req.params.id)),
  );

  r.post(
    '/celebrations/:id/gifts/goals',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Add a money gift goal',
        description:
          'targetPaise ≥ 100 or null; imageUrl https:// (never downloaded); status default active; ' +
          `progressDisplay default amount. The goal goes last. More than ${MAX_GIFT_GOALS}: 409 limit_reached.`,
        security,
        params: CelebrationParams,
        body: CreateGoalBody,
        response: { 201: GoalResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req, reply) =>
      reply.code(201).send(await service.createGoal(req.user!.id, new ObjectId(req.params.id), req.body)),
  );

  r.post(
    '/celebrations/:id/gifts/goals/reorder',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Reorder the goals: every goal id exactly once',
        description: 'Each goal’s order becomes its index. Does not change version.',
        security,
        params: CelebrationParams,
        body: ReorderGoalsBody,
        response: { 200: GoalListResponse, ...writeErrs },
      },
    },
    async (req) => service.reorderGoals(req.user!.id, new ObjectId(req.params.id), req.body.goalIds),
  );

  r.patch(
    '/celebrations/:id/gifts/goals/:goalId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Change a goal (partial)',
        description:
          'Nullable fields take null (or blank) to clear them. confirmedPaise is never set here: only ' +
          'marking pledges received moves it. A stale expectedVersion: 409 version_conflict with details.goal.',
        security,
        params: GoalParams,
        body: PatchGoalBody,
        response: { 200: GoalResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req) =>
      service.updateGoal(
        req.user!.id,
        new ObjectId(req.params.id),
        new ObjectId(req.params.goalId),
        req.body,
      ),
  );

  r.delete(
    '/celebrations/:id/gifts/goals/:goalId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Delete a goal that has no pledges',
        description:
          'With any pledge (whatever its status): 409 has_pledges (details.pledges). Money history is ' +
          'never deleted: close or hide the goal instead.',
        security,
        params: GoalParams,
        response: { 204: NoContent, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req, reply) => {
      await service.deleteGoal(req.user!.id, new ObjectId(req.params.id), new ObjectId(req.params.goalId));
      return reply.code(204).send(null);
    },
  );

  // --- pledges ---------------------------------------------------------------------------------------

  r.get(
    '/celebrations/:id/gifts/pledges',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'Every pledge, newest first, with its goal and guest (owner or partner)',
        description:
          `Pages of up to ${PLEDGE_PAGE_MAX} (default 100). Filter by status and/or goalId (a goal id, or ` +
          "'general'). Pass nextCursor as ?cursor= for the next page. guest is null when the couple has " +
          'deleted the guest since; goal is null for General gifts.',
        security,
        params: CelebrationParams,
        querystring: PledgeListQuery,
        response: { 200: PledgeListResponse, ...errs },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return service.listPledges(req.user!.id, new ObjectId(req.params.id), req.query);
    },
  );

  r.get(
    '/celebrations/:id/gifts/pledges/export.csv',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'Download every pledge as CSV (owner or partner)',
        description:
          '200 text/csv; charset=utf-8, UTF-8 with a BOM, RFC 4180, Content-Disposition: attachment; ' +
          'filename="<slug>-money-gifts.csv". Oldest first: Pledged at (site time zone), Goal ("General ' +
          'gift" when none), Amount (₹) as plain digits with 2 decimals, Status, Guest ("Removed guest" ' +
          'when deleted), Household, Phone, Email, UPI reference, Message, Via, Decided by, Decided at. ' +
          "Cells starting with = + - @, a tab or CR get a leading ' so spreadsheets never run them.",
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

  r.patch(
    '/celebrations/:id/gifts/pledges/:pledgeId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Mark a pledge received or rejected, or back to pending',
        description:
          'The only way a pledge becomes received. received adds its amount to the goal’s confirmedPaise; ' +
          'leaving received takes it off; both in the same transaction as the status change. The same ' +
          'status again changes nothing. A withdrawn pledge is final: 409 pledge_withdrawn. A stale ' +
          'expectedVersion: 409 version_conflict with details.pledge.',
        security,
        params: PledgeParams,
        body: PatchPledgeBody,
        response: { 200: PledgeResponse, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req) =>
      service.setPledgeStatus(
        req.user!.id,
        new ObjectId(req.params.id),
        new ObjectId(req.params.pledgeId),
        req.body.status,
        req.body.expectedVersion,
      ),
  );

  r.get(
    '/celebrations/:id/gifts/summary',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'Money gift totals (owner or partner; never public)',
        description:
          'confirmedPaise is the sum of received pledges; pending ones are counted and summed separately. ' +
          'perGoal lists every goal in order, then General gift (goalId null).',
        security,
        params: CelebrationParams,
        response: { 200: GiftSummaryResponse, ...errs },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return service.summary(req.user!.id, new ObjectId(req.params.id));
    },
  );
}
