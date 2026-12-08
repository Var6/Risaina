import { fileTypeFromBuffer } from 'file-type';
import { type AnyBulkWriteOperation, ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import { type TxSession, withTransaction } from '../../db/transactions.js';
import type { CelebrationMediaDoc } from '../../db/types.js';
import { errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { CelebrationAccess, type ManagedCelebration } from './access.js';
import { SiteLinkService } from './link-check-service.js';
import {
  IMAGE_CONTENT_TYPES,
  MANUAL_CHECK_INTERVAL_MS,
  MAX_ALBUM_LINKS,
  MAX_CELEBRATION_MEDIA_BYTES,
  MAX_GALLERY_ITEMS,
  MAX_INVITATION_ITEMS,
  MEDIA_ALBUMS,
  MEDIA_EXT,
  MEDIA_IMAGE_MAX_BYTES,
  MEDIA_PDF_MAX_BYTES,
  MEDIA_THUMB_MAX_BYTES,
  type MediaExternalInput,
  type MediaItemDto,
  type MediaUploadInput,
  PDF_CONTENT_TYPE,
} from './media-schemas.js';
import {
  countingFilter,
  deleteMediaObjects,
  discardMedia,
  type MediaStoreDeps,
  markDeleted,
  signedMediaUrl,
  storageUsed,
} from './media-store.js';

const SNIFF_BYTES = 4100;
const MANAGED_ALBUMS = { $in: [...MEDIA_ALBUMS] };

/** The SiteLinkService of an app context (link checks after the response, in the background). */
export function siteLinksOf(ctx: AppContext): SiteLinkService {
  return new SiteLinkService({
    db: ctx.db,
    linkChecker: ctx.linkChecker,
    now: ctx.now,
    logger: ctx.logger,
    background: ctx.background,
  });
}

function baseType(contentType: string | null | undefined): string {
  return (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

function blankToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value.trim() === '' ? null : value.trim();
}

/**
 * Photos, PDFs and links of a wedding site (stage 10 contract §1–4), stored in `celebrationMedia` and
 * generalised from the stage 7 UPI QR flow: presign → PUT (the website's server does it, so the bucket
 * needs no CORS) → complete, which checks the stored object and attaches it.
 *
 * - Every write that must agree with others (the row, the album limits, the site's bytes, the cover,
 *   an event's invitation, a gift's picture) runs in one transaction. Each one first bumps
 *   `celebrations.mediaSeq`, so two concurrent writes on a site conflict and run one after the other.
 * - Storage objects are deleted only after the commit (a transaction may be retried); a failed delete
 *   leaves `objectDeleted: false` for the cleanup worker.
 * - Access is CelebrationAccess (owner or partner; anyone else 404). The UPI QR ('upi_qr') is not
 *   managed here: it keeps its own routes and rules.
 */
export class MediaService {
  private readonly access: CelebrationAccess;
  private readonly links: SiteLinkService;

  constructor(private readonly ctx: AppContext) {
    this.access = new CelebrationAccess(ctx.db);
    this.links = siteLinksOf(ctx);
  }

  private get store(): MediaStoreDeps {
    return { db: this.ctx.db, storage: this.ctx.storage, logger: this.ctx.logger, now: this.ctx.now };
  }

  private tx<T>(work: (session: TxSession) => Promise<T>): Promise<T> {
    return withTransaction(this.ctx.mongoDb.client, work);
  }

  /** Serialises media writes of one site: concurrent transactions conflict on this document. */
  private async lock(celebrationId: ObjectId, session: TxSession): Promise<void> {
    const res = await this.ctx.db.celebrations.updateOne(
      { _id: celebrationId },
      { $inc: { mediaSeq: 1 } },
      { session },
    );
    if (res.matchedCount === 0) throw errors.notFound('Celebration');
  }

  // --- uploads ------------------------------------------------------------------------------------

  /** POST /celebrations/:id/media/uploads: a pending row and the signed PUT URL(s). */
  async createUpload(
    userId: string,
    id: ObjectId,
    input: MediaUploadInput,
  ): Promise<{
    mediaId: string;
    uploadUrl: string;
    headers: Record<string, string>;
    thumbUploadUrl?: string;
    thumbHeaders?: Record<string, string>;
    expiresAt: string;
  }> {
    const { celebration, scope } = await this.access.require(userId, id);
    const contentType = baseType(input.contentType);
    const isImage = (IMAGE_CONTENT_TYPES as readonly string[]).includes(contentType);
    const isPdf = contentType === PDF_CONTENT_TYPE;
    if (!isImage && !isPdf) {
      throw errors.unsupportedMedia('Upload a JPEG, PNG or WebP image (or a PDF for an invitation)');
    }
    if (isPdf && input.album !== 'invitation') {
      throw errors.unsupportedMedia('PDFs can only be added to an event invitation');
    }
    const max = isPdf ? MEDIA_PDF_MAX_BYTES : MEDIA_IMAGE_MAX_BYTES;
    if (input.size > max) {
      throw errors.payloadTooLarge(`${isPdf ? 'PDFs' : 'Images'} are limited to ${max} bytes`);
    }
    const thumbType = input.thumb ? baseType(input.thumb.contentType) : null;
    if (input.thumb) {
      if (!(IMAGE_CONTENT_TYPES as readonly string[]).includes(thumbType ?? '')) {
        throw errors.unsupportedMedia('The thumbnail must be a JPEG, PNG or WebP image');
      }
      if (input.thumb.size > MEDIA_THUMB_MAX_BYTES) {
        throw errors.payloadTooLarge(`Thumbnails are limited to ${MEDIA_THUMB_MAX_BYTES} bytes`);
      }
    }
    const target = await this.checkTarget(celebration._id, input.album, input.eventId, input.ownerRef);

    const mediaId = newId();
    const base = `celebrations/${celebration._id.toHexString()}/${input.album}/${mediaId.toHexString()}`;
    const now = this.ctx.now();
    const doc: CelebrationMediaDoc = {
      _id: mediaId,
      celebrationId: celebration._id,
      kind: 'upload',
      type: isPdf ? 'pdf' : 'image',
      album: input.album,
      r2Key: `${base}.${MEDIA_EXT[contentType]}`,
      mimeType: contentType,
      sizeBytes: input.size,
      status: 'pending',
      uploadedBy: scope.me,
      objectDeleted: false,
      createdAt: now,
      readyAt: null,
      deletedAt: null,
      ...(target.eventId ? { eventId: target.eventId } : {}),
      ...(target.ownerRef ? { ownerRef: target.ownerRef } : {}),
      caption: blankToNull(input.caption),
      width: input.width ?? null,
      height: input.height ?? null,
      ...(input.thumb && thumbType
        ? {
            thumbR2Key: `${base}.thumb.${MEDIA_EXT[thumbType]}`,
            thumbMimeType: thumbType,
            thumbSizeBytes: input.thumb.size,
          }
        : {}),
      updatedAt: now,
    };
    const adding = input.size + (input.thumb?.size ?? 0);
    const replaced = await this.tx(async (session) => {
      await this.lock(celebration._id, session);
      // A single-picture album (cover, a gift's or goal's picture): an older upload never completed goes.
      const replaced =
        input.album === 'cover' || input.album === 'registry' || input.album === 'goal'
          ? await markDeleted(
              this.ctx.db,
              {
                celebrationId: celebration._id,
                album: input.album,
                status: 'pending',
                ...(target.ownerRef ? { ownerRef: target.ownerRef } : {}),
              },
              now,
              session,
            )
          : [];
      await this.checkAlbumLimit(celebration._id, input.album, target.eventId, now, session);
      const used = await storageUsed(
        this.ctx.db,
        celebration._id,
        now,
        this.ctx.env.media.uploadUrlTtlSeconds,
        session,
      );
      if (used + adding > MAX_CELEBRATION_MEDIA_BYTES)
        throw errors.storageFull(used, MAX_CELEBRATION_MEDIA_BYTES);
      await this.ctx.db.celebrationMedia.insertOne(doc, { session });
      return replaced;
    });
    await deleteMediaObjects(this.store, replaced);

    const ttl = this.ctx.env.media.uploadUrlTtlSeconds;
    const main = await this.ctx.storage.presignUpload(doc.r2Key!, contentType, input.size, ttl);
    const thumb =
      doc.thumbR2Key && doc.thumbMimeType && doc.thumbSizeBytes
        ? await this.ctx.storage.presignUpload(doc.thumbR2Key, doc.thumbMimeType, doc.thumbSizeBytes, ttl)
        : null;
    return {
      mediaId: mediaId.toHexString(),
      uploadUrl: main.url,
      headers: main.headers,
      ...(thumb ? { thumbUploadUrl: thumb.url, thumbHeaders: thumb.headers } : {}),
      expiresAt: main.expiresAt.toISOString(),
    };
  }

  /**
   * POST /celebrations/:id/media/:mediaId/complete. Checks the stored object (and thumb): it must exist
   * (409 media_not_ready), be the declared size (422 upload_mismatch) and really be the declared type
   * (magic bytes; 415). A failed size or type check discards the upload, objects included. Then the row
   * is ready and attached in one transaction. Completing a ready item again gives the same answer.
   */
  async complete(userId: string, id: ObjectId, mediaId: ObjectId): Promise<MediaItemDto> {
    const managed = await this.access.require(userId, id);
    const { celebration } = managed;
    const media = await this.ctx.db.celebrationMedia.findOne({
      _id: mediaId,
      celebrationId: celebration._id,
      album: MANAGED_ALBUMS,
    });
    if (!media || media.status === 'deleted' || media.kind !== 'upload' || !media.r2Key) {
      throw errors.notFound('Upload');
    }
    if (media.status === 'ready') return this.toDto(media);

    await this.verifyObject(media, media.r2Key, media.mimeType ?? '', media.sizeBytes ?? -1, 'file');
    if (media.thumbR2Key) {
      await this.verifyObject(
        media,
        media.thumbR2Key,
        media.thumbMimeType ?? '',
        media.thumbSizeBytes ?? -1,
        'thumbnail',
      );
    }

    let discarded: CelebrationMediaDoc[] = [];
    let ready: CelebrationMediaDoc | null;
    try {
      ready = await this.tx(async (session) => {
        const now = this.ctx.now();
        await this.lock(celebration._id, session);
        const order = await this.nextOrder(celebration._id, media.album, media.eventId, session);
        const row = await this.ctx.db.celebrationMedia.findOneAndUpdate(
          { _id: media._id, status: 'pending' },
          { $set: { status: 'ready', readyAt: now, order, updatedAt: now } },
          { session, returnDocument: 'after' },
        );
        if (!row) return null;
        discarded = await this.attach(managed, row, now, session);
        return row;
      });
    } catch (err) {
      // The gift, goal or event it was for is gone: the upload goes too.
      if (err instanceof TargetGone) {
        await discardMedia(this.store, [media]);
        throw errors.notFound(err.what);
      }
      throw err;
    }
    if (!ready) {
      // Completed (or deleted) by a concurrent request meanwhile.
      const fresh = await this.ctx.db.celebrationMedia.findOne({ _id: media._id, status: 'ready' });
      if (!fresh) throw errors.notFound('Upload');
      return this.toDto(fresh);
    }
    await deleteMediaObjects(this.store, discarded);
    if (ready.album === 'registry' || ready.album === 'goal') this.links.syncSoon(celebration._id);
    return this.toDto(ready);
  }

  private async verifyObject(
    media: CelebrationMediaDoc,
    key: string,
    mimeType: string,
    declared: number,
    what: 'file' | 'thumbnail',
  ): Promise<void> {
    const head = await this.ctx.storage.head(key);
    if (!head) throw errors.mediaNotReady(`The ${what} has not been uploaded yet`);
    if (head.sizeBytes !== declared) {
      await discardMedia(this.store, [media]);
      throw errors.uploadMismatch(`The uploaded ${what} is not the size that was declared`, {
        declared,
        actual: head.sizeBytes,
      });
    }
    if (head.contentType && baseType(head.contentType) !== mimeType) {
      await discardMedia(this.store, [media]);
      throw errors.unsupportedMedia(`The uploaded ${what}'s Content-Type does not match the declared one`);
    }
    const prefix = await this.ctx.storage.readPrefix(key, SNIFF_BYTES);
    const sniffed = prefix ? await fileTypeFromBuffer(prefix) : undefined;
    if (sniffed?.mime !== mimeType) {
      await discardMedia(this.store, [media]);
      throw errors.unsupportedMedia(`The uploaded ${what} is not the type that was declared`);
    }
  }

  // --- external links -----------------------------------------------------------------------------

  /** POST /celebrations/:id/media/external: stored (never downloaded), attached at once, checked after. */
  async addExternal(userId: string, id: ObjectId, input: MediaExternalInput): Promise<MediaItemDto> {
    const managed = await this.access.require(userId, id);
    const { celebration, scope } = managed;
    if ((input.album === 'cover' || input.album === 'gallery') && input.type !== 'image') {
      throw errors.validation('A cover or gallery link must be an image', [
        { path: '/type', message: "must be 'image' for this album" },
      ]);
    }
    if (input.album === 'album_link' && input.type !== 'link') {
      throw errors.validation('An album link is a page to open', [
        { path: '/type', message: "must be 'link' for album_link" },
      ]);
    }
    const target = await this.checkTarget(celebration._id, input.album, input.eventId, undefined);
    const mediaId = newId();
    const { doc, discarded } = await this.tx(async (session) => {
      const now = this.ctx.now();
      await this.lock(celebration._id, session);
      await this.checkAlbumLimit(celebration._id, input.album, target.eventId, now, session);
      const doc: CelebrationMediaDoc = {
        _id: mediaId,
        celebrationId: celebration._id,
        kind: 'external',
        type: input.type,
        album: input.album,
        url: input.url,
        status: 'ready',
        uploadedBy: scope.me,
        objectDeleted: true, // nothing stored
        createdAt: now,
        readyAt: now,
        deletedAt: null,
        ...(target.eventId ? { eventId: target.eventId } : {}),
        caption: blankToNull(input.caption),
        width: input.width ?? null,
        height: input.height ?? null,
        order: await this.nextOrder(celebration._id, input.album, target.eventId, session),
        linkCheck: { status: 'unchecked', httpStatus: null, checkedAt: null, nextCheckAt: now },
        updatedAt: now,
      };
      await this.ctx.db.celebrationMedia.insertOne(doc, { session });
      return { doc, discarded: await this.attach(managed, doc, now, session) };
    });
    await deleteMediaObjects(this.store, discarded);
    this.links.checkMediaSoon(doc);
    return this.toDto(doc);
  }

  // --- reading and editing ------------------------------------------------------------------------

  /** GET /celebrations/:id/media: ready items, by album then order (per event for invitations). */
  async list(
    userId: string,
    id: ObjectId,
    query: { album?: string | undefined; eventId?: string | undefined },
  ): Promise<{ items: MediaItemDto[]; storage: { usedBytes: number; limitBytes: number } }> {
    const { celebration } = await this.access.require(userId, id);
    const rows = await this.ctx.db.celebrationMedia
      .find({
        celebrationId: celebration._id,
        status: 'ready',
        album: query.album ?? MANAGED_ALBUMS,
        ...(query.eventId ? { eventId: new ObjectId(query.eventId) } : {}),
      })
      .sort({ album: 1, eventId: 1, order: 1, _id: 1 })
      .limit(1000)
      .toArray();
    const usedBytes = await storageUsed(
      this.ctx.db,
      celebration._id,
      this.ctx.now(),
      this.ctx.env.media.uploadUrlTtlSeconds,
    );
    return {
      items: await Promise.all(rows.map((r) => this.toDto(r))),
      storage: { usedBytes, limitBytes: MAX_CELEBRATION_MEDIA_BYTES },
    };
  }

  /** PATCH /celebrations/:id/media/:mediaId: the caption. */
  async patch(
    userId: string,
    id: ObjectId,
    mediaId: ObjectId,
    input: { caption?: string | null | undefined },
  ): Promise<MediaItemDto> {
    const { celebration } = await this.access.require(userId, id);
    const set: Partial<CelebrationMediaDoc> = { updatedAt: this.ctx.now() };
    if (input.caption !== undefined) set.caption = blankToNull(input.caption);
    const row = await this.ctx.db.celebrationMedia.findOneAndUpdate(
      { _id: mediaId, celebrationId: celebration._id, album: MANAGED_ALBUMS, status: 'ready' },
      { $set: set },
      { returnDocument: 'after' },
    );
    if (!row) throw errors.notFound('Media');
    return this.toDto(row);
  }

  /**
   * PUT /celebrations/:id/media/order: `ids` must be exactly the album's ready items (that event's, for
   * an invitation), each once; 400 validation_failed otherwise. An invitation's mediaIds follow.
   */
  async reorder(
    userId: string,
    id: ObjectId,
    input: { album: string; eventId?: string | undefined; ids: string[] },
  ): Promise<{ items: MediaItemDto[] }> {
    const { celebration } = await this.access.require(userId, id);
    let eventId: ObjectId | undefined;
    if (input.album === 'invitation') {
      if (!input.eventId) {
        throw errors.validation('eventId is required for an invitation', [
          { path: '/eventId', message: 'required' },
        ]);
      }
      eventId = new ObjectId(input.eventId);
      const event = await this.ctx.db.celebrationEvents.findOne({
        _id: eventId,
        celebrationId: celebration._id,
      });
      if (!event) throw errors.notFound('Event');
    } else if (input.eventId) {
      throw errors.validation('eventId is only for an invitation', [
        { path: '/eventId', message: 'not allowed' },
      ]);
    }
    const filter = {
      celebrationId: celebration._id,
      album: input.album,
      status: 'ready' as const,
      ...(eventId ? { eventId } : {}),
    };
    const rows = await this.ctx.db.celebrationMedia.find(filter).toArray();
    const known = new Set(rows.map((r) => r._id.toHexString()));
    const seen = new Set<string>();
    input.ids.forEach((mid, i) => {
      if (seen.has(mid)) {
        throw errors.validation('Each id must appear once', [{ path: `/ids/${i}`, message: 'duplicate id' }]);
      }
      seen.add(mid);
      if (!known.has(mid)) {
        throw errors.validation('Not a ready item of this album', [
          { path: `/ids/${i}`, message: 'unknown id' },
        ]);
      }
    });
    if (seen.size !== known.size) {
      throw errors.validation('ids must list every ready item of the album', [
        { path: '/ids', message: `expected ${known.size} ids, got ${seen.size}` },
      ]);
    }
    await this.tx(async (session) => {
      const now = this.ctx.now();
      await this.lock(celebration._id, session);
      const ops: AnyBulkWriteOperation<CelebrationMediaDoc>[] = input.ids.map((mid, order) => ({
        updateOne: {
          filter: { _id: new ObjectId(mid), ...filter },
          update: { $set: { order, updatedAt: now } },
        },
      }));
      if (ops.length > 0) await this.ctx.db.celebrationMedia.bulkWrite(ops, { ordered: true, session });
      if (eventId) await this.syncInvitation(celebration._id, eventId, session);
    });
    const ordered = await this.ctx.db.celebrationMedia.find(filter).sort({ order: 1, _id: 1 }).toArray();
    return { items: await Promise.all(ordered.map((r) => this.toDto(r))) };
  }

  /** DELETE /celebrations/:id/media/:mediaId: detached everywhere, then its object and thumb go. */
  async remove(userId: string, id: ObjectId, mediaId: ObjectId): Promise<void> {
    const managed = await this.access.require(userId, id);
    const { celebration, scope } = managed;
    const removed = await this.tx(async (session) => {
      const now = this.ctx.now();
      await this.lock(celebration._id, session);
      const [row] = await markDeleted(
        this.ctx.db,
        { _id: mediaId, celebrationId: celebration._id, album: MANAGED_ALBUMS },
        now,
        session,
      );
      if (!row) throw errors.notFound('Media');
      await detach(this.ctx, row, scope.me, now, session);
      return row;
    });
    await deleteMediaObjects(this.store, [removed]);
  }

  /** POST /celebrations/:id/media/:mediaId/check: a fresh check of an external item, at most 1 a minute. */
  async check(userId: string, id: ObjectId, mediaId: ObjectId): Promise<MediaItemDto> {
    const { celebration } = await this.access.require(userId, id);
    const row = await this.ctx.db.celebrationMedia.findOne({
      _id: mediaId,
      celebrationId: celebration._id,
      album: MANAGED_ALBUMS,
      status: 'ready',
    });
    if (!row) throw errors.notFound('Media');
    if (row.kind !== 'external') {
      throw errors.validation('Only external links are checked; uploads are stored with the site');
    }
    const now = this.ctx.now();
    const since = new Date(now.getTime() - MANUAL_CHECK_INTERVAL_MS);
    const claimed = await this.ctx.db.celebrationMedia.findOneAndUpdate(
      {
        _id: row._id,
        $or: [{ lastManualCheckAt: { $exists: false } }, { lastManualCheckAt: { $lte: since } }],
      },
      { $set: { lastManualCheckAt: now } },
      { returnDocument: 'after' },
    );
    if (!claimed) {
      const last = row.lastManualCheckAt?.getTime() ?? now.getTime();
      throw errors.rateLimited(
        (last + MANUAL_CHECK_INTERVAL_MS - now.getTime()) / 1000,
        'Checked a moment ago; try again in a minute',
      );
    }
    const checked = await this.links.checkMedia(claimed);
    return this.toDto(checked ?? claimed);
  }

  /** GET /celebrations/:id/link-checks. */
  async linkChecks(userId: string, id: ObjectId) {
    const { celebration } = await this.access.require(userId, id);
    return { items: await this.links.list(celebration._id) };
  }

  // --- helpers ------------------------------------------------------------------------------------

  /** What an item is for: an event (invitation) or a gift / goal (registry, goal). 400 / 404 otherwise. */
  private async checkTarget(
    celebrationId: ObjectId,
    album: string,
    eventIdIn: string | undefined,
    ownerRefIn: string | undefined,
  ): Promise<{ eventId?: ObjectId; ownerRef?: ObjectId }> {
    const out: { eventId?: ObjectId; ownerRef?: ObjectId } = {};
    if (album === 'invitation') {
      if (!eventIdIn) {
        throw errors.validation('eventId is required for an invitation', [
          { path: '/eventId', message: 'required' },
        ]);
      }
      out.eventId = new ObjectId(eventIdIn);
      if (!(await this.ctx.db.celebrationEvents.findOne({ _id: out.eventId, celebrationId }))) {
        throw errors.notFound('Event');
      }
    } else if (eventIdIn) {
      throw errors.validation('eventId is only for an invitation', [
        { path: '/eventId', message: 'not allowed' },
      ]);
    }
    if (album === 'registry' || album === 'goal') {
      if (!ownerRefIn) {
        throw errors.validation('ownerRef is required for a gift or goal picture', [
          { path: '/ownerRef', message: 'required' },
        ]);
      }
      out.ownerRef = new ObjectId(ownerRefIn);
      const found =
        album === 'registry'
          ? await this.ctx.db.registryItems.findOne(
              { _id: out.ownerRef, celebrationId },
              { projection: { _id: 1 } },
            )
          : await this.ctx.db.giftGoals.findOne(
              { _id: out.ownerRef, celebrationId },
              { projection: { _id: 1 } },
            );
      if (!found) throw errors.notFound(album === 'registry' ? 'Gift' : 'Gift goal');
    } else if (ownerRefIn) {
      throw errors.validation('ownerRef is only for a gift or goal picture', [
        { path: '/ownerRef', message: 'not allowed' },
      ]);
    }
    return out;
  }

  private async checkAlbumLimit(
    celebrationId: ObjectId,
    album: string,
    eventId: ObjectId | undefined,
    now: Date,
    session: TxSession,
  ): Promise<void> {
    const max =
      album === 'gallery'
        ? MAX_GALLERY_ITEMS
        : album === 'album_link'
          ? MAX_ALBUM_LINKS
          : album === 'invitation'
            ? MAX_INVITATION_ITEMS
            : null;
    if (max === null) return;
    const count = await this.ctx.db.celebrationMedia.countDocuments(
      {
        celebrationId,
        album,
        ...(album === 'invitation' ? { eventId } : {}),
        ...countingFilter(now, this.ctx.env.media.uploadUrlTtlSeconds),
      },
      { session },
    );
    if (count >= max) throw errors.mediaLimit(album, max);
  }

  /** One after the last ready item of the album (of the event, for an invitation). */
  private async nextOrder(
    celebrationId: ObjectId,
    album: string,
    eventId: ObjectId | undefined,
    session: TxSession,
  ): Promise<number> {
    const last = await this.ctx.db.celebrationMedia.findOne(
      { celebrationId, album, status: 'ready', ...(album === 'invitation' ? { eventId } : {}) },
      { sort: { order: -1 }, projection: { order: 1 }, session },
    );
    return typeof last?.order === 'number' ? last.order + 1 : 0;
  }

  /**
   * Attaches a row that just became ready, inside the transaction; returns rows it replaced (their
   * objects go after the commit). Cover: celebration.cover (version + 1). Gift or goal: its imageMediaId,
   * clearing imageUrl (version + 1). Invitation: the event's mediaIds.
   */
  private async attach(
    managed: ManagedCelebration,
    row: CelebrationMediaDoc,
    now: Date,
    session: TxSession,
  ): Promise<CelebrationMediaDoc[]> {
    const { db } = this.ctx;
    const celebrationId = managed.celebration._id;
    const me = managed.scope.me;
    if (row.album === 'cover') {
      const old = await markDeleted(
        db,
        { celebrationId, album: 'cover', status: 'ready', _id: { $ne: row._id } },
        now,
        session,
      );
      await db.celebrations.updateOne(
        { _id: celebrationId },
        { $set: { cover: { mediaId: row._id }, updatedAt: now, updatedBy: me }, $inc: { version: 1 } },
        { session },
      );
      return old;
    }
    if (row.album === 'registry' || row.album === 'goal') {
      const set = { imageMediaId: row._id, imageUrl: null, updatedAt: now, updatedBy: me };
      const filter = { _id: row.ownerRef!, celebrationId };
      const update = { $set: set, $inc: { version: 1 } };
      const res =
        row.album === 'registry'
          ? await db.registryItems.updateOne(filter, update, { session })
          : await db.giftGoals.updateOne(filter, update, { session });
      if (res.matchedCount === 0) throw new TargetGone(row.album === 'registry' ? 'Gift' : 'Gift goal');
      return markDeleted(
        db,
        { celebrationId, album: row.album, ownerRef: row.ownerRef!, status: 'ready', _id: { $ne: row._id } },
        now,
        session,
      );
    }
    if (row.album === 'invitation') {
      if (!(await this.syncInvitation(celebrationId, row.eventId!, session))) throw new TargetGone('Event');
    }
    return [];
  }

  private syncInvitation(celebrationId: ObjectId, eventId: ObjectId, session: TxSession): Promise<boolean> {
    return syncInvitation(this.ctx, celebrationId, eventId, session);
  }

  private async toDto(m: CelebrationMediaDoc): Promise<MediaItemDto> {
    const upload = m.kind === 'upload' && typeof m.r2Key === 'string';
    return {
      id: m._id.toHexString(),
      album: m.album,
      kind: m.kind,
      type: m.type,
      url: upload ? await signedMediaUrl(this.ctx.storage, m.r2Key!) : (m.url ?? ''),
      thumbUrl: m.thumbR2Key ? await signedMediaUrl(this.ctx.storage, m.thumbR2Key) : null,
      caption: m.caption ?? null,
      width: m.width ?? null,
      height: m.height ?? null,
      eventId: m.eventId?.toHexString() ?? null,
      ownerRef: m.ownerRef?.toHexString() ?? null,
      order: m.order ?? 0,
      sizeBytes: upload ? (m.sizeBytes ?? 0) + (m.thumbSizeBytes ?? 0) : null,
      linkCheck:
        m.kind === 'external'
          ? {
              status: m.linkCheck?.status ?? 'unchecked',
              httpStatus: m.linkCheck?.httpStatus ?? null,
              checkedAt: m.linkCheck?.checkedAt?.toISOString() ?? null,
            }
          : null,
      createdAt: m.createdAt.toISOString(),
    };
  }
}

/** The gift, goal or event an upload was for has gone. */
class TargetGone extends Error {
  constructor(readonly what: string) {
    super(`${what} not found`);
  }
}

/**
 * An event's invitation.mediaIds := its ready invitation items in album order (mode kept; absent reads
 * as 'template'). Not a PATCH field, so the event's version stays. False when the event is gone.
 */
export async function syncInvitation(
  ctx: Pick<AppContext, 'db'>,
  celebrationId: ObjectId,
  eventId: ObjectId,
  session: TxSession,
): Promise<boolean> {
  const rows = await ctx.db.celebrationMedia
    .find(
      { celebrationId, album: 'invitation', eventId, status: 'ready' },
      { session, projection: { _id: 1 } },
    )
    .sort({ order: 1, _id: 1 })
    .toArray();
  const res = await ctx.db.celebrationEvents.updateOne(
    { _id: eventId, celebrationId },
    [
      {
        $set: {
          invitation: {
            mode: { $ifNull: ['$invitation.mode', 'template'] },
            mediaIds: { $literal: rows.map((r) => r._id) },
          },
        },
      },
    ],
    { session },
  );
  return res.matchedCount > 0;
}

/**
 * Inside a transaction: whatever pointed at a deleted item stops doing so. Cover → null (version + 1);
 * a gift's or goal's imageMediaId → null (version + 1); an invitation's mediaIds are re-listed.
 */
export async function detach(
  ctx: Pick<AppContext, 'db'>,
  row: CelebrationMediaDoc,
  actor: ObjectId,
  now: Date,
  session: TxSession,
): Promise<void> {
  const { db } = ctx;
  const celebrationId = row.celebrationId;
  if (row.album === 'cover') {
    await db.celebrations.updateOne(
      { _id: celebrationId, 'cover.mediaId': row._id },
      { $set: { cover: null, updatedAt: now, updatedBy: actor }, $inc: { version: 1 } },
      { session },
    );
  } else if (row.album === 'registry') {
    await db.registryItems.updateOne(
      { celebrationId, imageMediaId: row._id },
      { $set: { imageMediaId: null, updatedAt: now, updatedBy: actor }, $inc: { version: 1 } },
      { session },
    );
  } else if (row.album === 'goal') {
    await db.giftGoals.updateOne(
      { celebrationId, imageMediaId: row._id },
      { $set: { imageMediaId: null, updatedAt: now, updatedBy: actor }, $inc: { version: 1 } },
      { session },
    );
  } else if (row.album === 'invitation' && row.eventId) {
    await syncInvitation(ctx, celebrationId, row.eventId, session);
  }
}
