import { fileTypeFromBuffer } from 'file-type';
import type { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import type { CelebrationDoc, CelebrationMediaDoc } from '../../db/types.js';
import { errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { CelebrationAccess } from './access.js';
import { UPI_QR_CONTENT_TYPES, UPI_QR_MAX_BYTES, UPI_QR_URL_TTL_SECONDS } from './gift-schemas.js';
import type { CelebrationDto } from './schemas.js';
import { CelebrationService } from './service.js';

const ALBUM = 'upi_qr';
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const SNIFF_BYTES = 4100;

export interface UpiQrDto {
  mediaId: string;
  url: string;
  expiresAt: string;
}

/**
 * The couple's UPI QR (stage 7), uploaded straight to object storage (R2; the local driver in
 * development and tests) with the same presign → PUT → complete flow as chat media.
 *
 * Stored in `celebrationMedia` (album 'upi_qr'), not the chat `media` collection: `media` is
 * couple-scoped (coupleId required, partner events on ready, view-once rules), while a celebration
 * belongs to one account and must keep working for an unpaired owner and after an unlink.
 *
 * At most one ready QR per celebration: completing a new one points celebration.upi.qrMediaId at it
 * and deletes the previous one (row and object); starting a new upload discards abandoned pending ones.
 */
export class UpiQrService {
  private readonly access: CelebrationAccess;

  constructor(private readonly ctx: AppContext) {
    this.access = new CelebrationAccess(ctx.db);
  }

  /** POST /celebrations/:id/upi-qr/upload. */
  async createUpload(
    userId: string,
    id: ObjectId,
    input: { contentType: string; size: number },
  ): Promise<{ uploadUrl: string; mediaId: string; headers: Record<string, string>; expiresAt: string }> {
    const { celebration, scope } = await this.access.require(userId, id);
    const contentType = input.contentType.toLowerCase();
    if (!(UPI_QR_CONTENT_TYPES as readonly string[]).includes(contentType)) {
      throw errors.unsupportedMedia(`The QR must be one of ${UPI_QR_CONTENT_TYPES.join(', ')}`);
    }
    if (input.size > UPI_QR_MAX_BYTES) {
      throw errors.payloadTooLarge(`The QR image is limited to ${UPI_QR_MAX_BYTES} bytes (2 MB)`);
    }
    // Abandoned uploads (started, never completed) go: at most one pending QR per celebration.
    const pending = await this.ctx.db.celebrationMedia
      .find({ celebrationId: celebration._id, album: ALBUM, status: 'pending' })
      .toArray();
    for (const m of pending) await this.discard(m);

    const mediaId = newId();
    const doc: CelebrationMediaDoc = {
      _id: mediaId,
      celebrationId: celebration._id,
      kind: 'upload',
      type: 'image',
      album: ALBUM,
      r2Key: `celebrations/${celebration._id.toHexString()}/${ALBUM}/${mediaId.toHexString()}.${EXT[contentType]}`,
      mimeType: contentType,
      sizeBytes: input.size,
      status: 'pending',
      uploadedBy: scope.me,
      objectDeleted: false,
      createdAt: this.ctx.now(),
      readyAt: null,
      deletedAt: null,
    };
    await this.ctx.db.celebrationMedia.insertOne(doc);
    const presigned = await this.ctx.storage.presignUpload(
      doc.r2Key,
      doc.mimeType,
      doc.sizeBytes,
      this.ctx.env.media.uploadUrlTtlSeconds,
    );
    return {
      uploadUrl: presigned.url,
      mediaId: mediaId.toHexString(),
      headers: presigned.headers,
      expiresAt: presigned.expiresAt.toISOString(),
    };
  }

  /**
   * POST /celebrations/:id/upi-qr/complete. Checks that the object exists, is at most 2 MB and the
   * declared size, has the declared type and really is that image (magic bytes); otherwise the upload
   * is discarded. Then celebration.upi.qrMediaId points at it and the previous QR is deleted.
   */
  async complete(
    userId: string,
    id: ObjectId,
    mediaId: ObjectId,
  ): Promise<{ celebration: CelebrationDto; qr: UpiQrDto | null }> {
    const managed = await this.access.require(userId, id);
    const { celebration } = managed;
    const media = await this.ctx.db.celebrationMedia.findOne({
      _id: mediaId,
      celebrationId: celebration._id,
      album: ALBUM,
    });
    if (!media || media.status === 'deleted') throw errors.notFound('QR upload');
    if (media.status === 'ready') {
      // Completing twice: the same answer, when it is still the current QR.
      if (celebration.upi?.qrMediaId?.equals(media._id)) {
        const dto = await new CelebrationService(this.ctx).get(userId, id);
        return { celebration: dto.celebration, qr: await this.signed(media) };
      }
      throw errors.notFound('QR upload');
    }

    const head = await this.ctx.storage.head(media.r2Key);
    if (!head) throw errors.mediaNotReady('The QR image has not been uploaded yet');
    if (head.sizeBytes > UPI_QR_MAX_BYTES) {
      await this.discard(media);
      throw errors.payloadTooLarge(`The QR image is limited to ${UPI_QR_MAX_BYTES} bytes (2 MB)`);
    }
    if (head.sizeBytes !== media.sizeBytes) {
      await this.discard(media);
      throw errors.validation('The uploaded file is not the size that was declared', {
        declared: media.sizeBytes,
        actual: head.sizeBytes,
      });
    }
    if (head.contentType && head.contentType.split(';')[0]?.trim().toLowerCase() !== media.mimeType) {
      await this.discard(media);
      throw errors.unsupportedMedia('The uploaded Content-Type does not match the declared contentType');
    }
    const prefix = await this.ctx.storage.readPrefix(media.r2Key, SNIFF_BYTES);
    const sniffed = prefix ? await fileTypeFromBuffer(prefix) : undefined;
    if (sniffed?.mime !== media.mimeType) {
      await this.discard(media);
      throw errors.unsupportedMedia('The uploaded file is not a PNG, JPEG or WebP image');
    }

    const now = this.ctx.now();
    const ready = await this.ctx.db.celebrationMedia.findOneAndUpdate(
      { _id: media._id, status: 'pending' },
      { $set: { status: 'ready', readyAt: now, sizeBytes: head.sizeBytes } },
      { returnDocument: 'after' },
    );
    if (!ready) throw errors.notFound('QR upload');
    let result: Awaited<ReturnType<CelebrationService['setUpiQr']>>;
    try {
      result = await new CelebrationService(this.ctx).setUpiQr(managed, ready._id);
    } catch (err) {
      await this.discard(ready);
      throw err;
    }
    // The old QR goes, row and object (and any other ready one a race may have left).
    const stale = await this.ctx.db.celebrationMedia
      .find({ celebrationId: celebration._id, album: ALBUM, status: 'ready', _id: { $ne: ready._id } })
      .toArray();
    for (const m of stale) await this.discard(m);
    return { celebration: result.celebration, qr: await this.signed(ready) };
  }

  /**
   * DELETE /celebrations/:id/upi-qr. With money gifts on and no UPI ID, removing the QR would leave
   * guests nowhere to pay: 409 upi_missing (add a UPI ID or turn money gifts off first). We refuse
   * rather than turn money gifts off silently, so the gifts page never disappears behind the couple's
   * back. Without a QR it changes nothing.
   */
  async remove(userId: string, id: ObjectId): Promise<{ celebration: CelebrationDto; qr: null }> {
    const managed = await this.access.require(userId, id);
    const current = managed.celebration.upi?.qrMediaId ?? null;
    const { celebration } = current
      ? await new CelebrationService(this.ctx).setUpiQr(managed, null)
      : await new CelebrationService(this.ctx).get(userId, id);
    const rows = await this.ctx.db.celebrationMedia
      .find({ celebrationId: managed.celebration._id, album: ALBUM, status: { $ne: 'deleted' } })
      .toArray();
    for (const m of rows) await this.discard(m);
    return { celebration, qr: null };
  }

  /** GET /celebrations/:id/upi-qr: the current QR with a signed URL, for the dashboard's preview. */
  async current(userId: string, id: ObjectId): Promise<{ qr: UpiQrDto | null }> {
    const { celebration } = await this.access.require(userId, id);
    const media = await this.currentMedia(celebration);
    return { qr: media ? await this.signed(media) : null };
  }

  /** The public page's QR: a 7-day signed GET URL, or null. */
  async publicQrUrl(celebration: CelebrationDoc): Promise<string | null> {
    const media = await this.currentMedia(celebration);
    return media ? (await this.signed(media)).url : null;
  }

  private async currentMedia(celebration: CelebrationDoc): Promise<CelebrationMediaDoc | null> {
    const qrId = celebration.upi?.qrMediaId;
    if (!qrId) return null;
    return this.ctx.db.celebrationMedia.findOne({
      _id: qrId,
      celebrationId: celebration._id,
      status: 'ready',
    });
  }

  private async signed(media: CelebrationMediaDoc): Promise<UpiQrDto> {
    const s = await this.ctx.storage.presignDownload(media.r2Key, UPI_QR_URL_TTL_SECONDS);
    return { mediaId: media._id.toHexString(), url: s.url, expiresAt: s.expiresAt.toISOString() };
  }

  /** Marks the row deleted and removes the object (a failed delete is logged; the row says so). */
  private async discard(media: CelebrationMediaDoc): Promise<void> {
    let objectDeleted = false;
    try {
      await this.ctx.storage.delete(media.r2Key);
      objectDeleted = true;
    } catch (err) {
      this.ctx.logger.warn(
        { mediaId: media._id.toHexString(), err: (err as Error).message },
        'celebration media: storage delete failed',
      );
    }
    await this.ctx.db.celebrationMedia.updateOne(
      { _id: media._id },
      { $set: { status: 'deleted', deletedAt: this.ctx.now(), objectDeleted } },
    );
  }
}
