import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import { ErrorEnvelope, NoContent } from '../shared/schemas.js';
import type { GuestRouteHooks } from './guest-routes.js';
import {
  LinkCheckListResponse,
  MAX_ALBUM_LINKS,
  MAX_GALLERY_ITEMS,
  MAX_INVITATION_ITEMS,
  MediaExternalBody,
  MediaItem,
  MediaListQuery,
  MediaListResponse,
  MediaOrderBody,
  MediaOrderResponse,
  MediaParams,
  MediaPatchBody,
  MediaUploadBody,
  MediaUploadResponse,
} from './media-schemas.js';
import { MediaService } from './media-service.js';
import { PERSONAL_CACHE_CONTROL } from './public-routes.js';
import { CelebrationParams } from './schemas.js';

const TAG = 'Celebrations';

const LIMITS =
  `409 media_limit (details.album, details.max) past ${MAX_GALLERY_ITEMS} gallery items (uploads and external ` +
  `images together), ${MAX_ALBUM_LINKS} album links or ${MAX_INVITATION_ITEMS} invitation items per event.`;

/**
 * Owner routes of a site's photos, PDFs and links (stage 10). Registered from celebrationRoutes so the
 * writes share its per-user write budget. Access: CelebrationAccess (owner or active-couple partner;
 * anyone else 404). Answers carrying signed URLs are never cached.
 */
export function registerMediaRoutes(app: FastifyInstance, ctx: AppContext, hooks: GuestRouteHooks): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const service = new MediaService(ctx);
  const security = [{ bearerAuth: [] }];
  const errs = { 400: ErrorEnvelope, 401: ErrorEnvelope, 404: ErrorEnvelope };
  const writeErrs = { ...errs, 429: ErrorEnvelope };

  r.post(
    '/celebrations/:id/media/uploads',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Start an upload (cover, gallery, invitation, gift or goal picture)',
        description:
          'Images image/jpeg | image/png | image/webp up to 3 MiB; PDFs (application/pdf) up to 4 MiB, invitation ' +
          'only; anything else 415 unsupported_media, too big 413 payload_too_large. An optional thumb ' +
          '(image, ≤ 300 KiB) gets its own upload URL. invitation needs eventId; registry and goal need ' +
          'ownerRef (the item or goal); elsewhere they are 400. ' +
          LIMITS +
          ' 409 storage_full (details.usedBytes, details.limitBytes) past 150 MiB of uploads per site. PUT ' +
          'the file (and thumb) with exactly the headers given (the website does it from its server: the ' +
          'bucket has no CORS), then call …/complete. The row is pending until then.',
        security,
        params: CelebrationParams,
        body: MediaUploadBody,
        response: {
          201: MediaUploadResponse,
          409: ErrorEnvelope,
          413: ErrorEnvelope,
          415: ErrorEnvelope,
          ...writeErrs,
        },
      },
    },
    async (req, reply) =>
      reply.code(201).send(await service.createUpload(req.user!.id, new ObjectId(req.params.id), req.body)),
  );

  r.post(
    '/celebrations/:id/media/:mediaId/complete',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Finish an upload: check the stored file (and thumb) and attach it',
        description:
          '409 media_not_ready until the file (and declared thumb) are uploaded. A size other than declared is ' +
          '422 upload_mismatch and a wrong type (Content-Type or magic bytes) 415; both discard the upload, ' +
          'objects included. Then it is ready and attached: a cover becomes celebration.cover (version + 1; ' +
          'the previous cover is deleted), a gift or goal picture its imageMediaId (imageUrl cleared, ' +
          'version + 1; the previous picture is deleted), an invitation item joins the event’s mediaIds. ' +
          'Completing again gives the same answer.',
        security,
        params: MediaParams,
        response: {
          200: MediaItem,
          409: ErrorEnvelope,
          415: ErrorEnvelope,
          422: ErrorEnvelope,
          ...writeErrs,
        },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return service.complete(req.user!.id, new ObjectId(req.params.id), new ObjectId(req.params.mediaId));
    },
  );

  r.post(
    '/celebrations/:id/media/external',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Add an external picture or link (stored, never downloaded)',
        description:
          'cover and gallery take type image; invitation image or link (with eventId); album_link type link. ' +
          'Registry and goal pictures by URL stay the item’s imageUrl. Attached at once like a completed ' +
          'upload; a link check runs after the answer (linkCheck.status starts unchecked). ' +
          LIMITS,
        security,
        params: CelebrationParams,
        body: MediaExternalBody,
        response: { 201: MediaItem, 409: ErrorEnvelope, ...writeErrs },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return reply
        .code(201)
        .send(await service.addExternal(req.user!.id, new ObjectId(req.params.id), req.body));
    },
  );

  r.get(
    '/celebrations/:id/media',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'The site’s ready photos, PDFs and links, by album then order',
        description:
          'Optional album and eventId filters. Uploads carry 7-day signed URLs; never cached. storage is the ' +
          'whole site’s uploaded bytes against the 150 MiB allowance. The UPI QR is not listed (GET …/upi-qr).',
        security,
        params: CelebrationParams,
        querystring: MediaListQuery,
        response: { 200: MediaListResponse, ...errs },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return service.list(req.user!.id, new ObjectId(req.params.id), req.query);
    },
  );

  r.put(
    '/celebrations/:id/media/order',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Reorder an album (gallery, album links, or one event’s invitation)',
        description:
          "ids must be exactly the album's ready items (that event's for invitation, which needs eventId), " +
          'each once; otherwise 400 validation_failed. An invitation’s mediaIds follow the new order.',
        security,
        params: CelebrationParams,
        body: MediaOrderBody,
        response: { 200: MediaOrderResponse, ...writeErrs },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return service.reorder(req.user!.id, new ObjectId(req.params.id), req.body);
    },
  );

  r.patch(
    '/celebrations/:id/media/:mediaId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Change an item’s caption',
        security,
        params: MediaParams,
        body: MediaPatchBody,
        response: { 200: MediaItem, ...writeErrs },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return service.patch(
        req.user!.id,
        new ObjectId(req.params.id),
        new ObjectId(req.params.mediaId),
        req.body,
      );
    },
  );

  r.delete(
    '/celebrations/:id/media/:mediaId',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Delete an item: detached everywhere, its object and thumb deleted',
        description:
          'A cover goes back to the template’s artwork (version + 1); a gift or goal loses its picture ' +
          '(version + 1); an invitation’s mediaIds lose it.',
        security,
        params: MediaParams,
        response: { 204: NoContent, ...writeErrs },
      },
    },
    async (req, reply) => {
      await service.remove(req.user!.id, new ObjectId(req.params.id), new ObjectId(req.params.mediaId));
      return reply.code(204).send(null);
    },
  );

  r.post(
    '/celebrations/:id/media/:mediaId/check',
    {
      ...hooks.write,
      schema: {
        tags: [TAG],
        summary: 'Check an external link again now',
        description:
          'External items only (an upload is 400). At most one per item per minute: 429 rate_limited with ' +
          'Retry-After. Takes up to 5 seconds; reads only the status and headers.',
        security,
        params: MediaParams,
        response: { 200: MediaItem, ...writeErrs },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return service.check(req.user!.id, new ObjectId(req.params.id), new ObjectId(req.params.mediaId));
    },
  );

  r.get(
    '/celebrations/:id/link-checks',
    {
      ...hooks.read,
      schema: {
        tags: [TAG],
        summary: 'Every external link the site uses, with its latest check (for "Links to fix")',
        description:
          'Media links (cover, gallery, invitation, album_link) and the gift, goal and venue URLs. status ' +
          'unchecked until the first check; those are checked in the background. Never cached.',
        security,
        params: CelebrationParams,
        response: { 200: LinkCheckListResponse, ...errs },
      },
    },
    async (req, reply) => {
      reply.header('cache-control', PERSONAL_CACHE_CONTROL);
      return service.linkChecks(req.user!.id, new ObjectId(req.params.id));
    },
  );
}
