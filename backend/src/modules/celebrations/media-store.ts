import type { Filter, ObjectId } from 'mongodb';
import type { Logger } from 'pino';
import type { Collections } from '../../db/collections.js';
import type { TxSession } from '../../db/transactions.js';
import type { CelebrationMediaDoc } from '../../db/types.js';
import type { StorageService } from '../../services/storage/types.js';
import { MEDIA_URL_TTL_SECONDS } from './media-schemas.js';

/**
 * Shared storage rules of celebrationMedia (the stage 7 UPI QR and the stage 10 photos, PDFs and links):
 * which objects a row owns, how a row is discarded, and which uploads count against the site's bytes.
 */

/** Grace after an upload URL expires before a pending row stops counting (the PUT may still be landing). */
const PENDING_GRACE_SECONDS = 10 * 60;

/** The storage objects a row may own: the upload and its thumb (external rows own none). */
export function mediaObjectKeys(m: Pick<CelebrationMediaDoc, 'r2Key' | 'thumbR2Key'>): string[] {
  return [m.r2Key, m.thumbR2Key].filter((k): k is string => typeof k === 'string' && k !== '');
}

export interface MediaStoreDeps {
  db: Collections;
  storage: Pick<StorageService, 'delete'>;
  logger: Pick<Logger, 'warn'>;
  now: () => Date;
}

/**
 * Deletes the objects of rows already marked deleted (or about to go) and records it. A failed delete is
 * logged (ids only) and left with objectDeleted: false, so the cleanup worker tries again.
 */
export async function deleteMediaObjects(deps: MediaStoreDeps, rows: CelebrationMediaDoc[]): Promise<number> {
  let deleted = 0;
  for (const m of rows) {
    if (m.objectDeleted) continue;
    let ok = true;
    for (const key of mediaObjectKeys(m)) {
      try {
        await deps.storage.delete(key);
      } catch (err) {
        ok = false;
        deps.logger.warn(
          { mediaId: m._id.toHexString(), err: (err as Error).message },
          'celebration media: storage delete failed',
        );
      }
    }
    if (ok) {
      await deps.db.celebrationMedia.updateOne({ _id: m._id }, { $set: { objectDeleted: true } });
      deleted++;
    }
  }
  return deleted;
}

/** Marks rows deleted, then removes their objects. */
export async function discardMedia(deps: MediaStoreDeps, rows: CelebrationMediaDoc[]): Promise<void> {
  if (rows.length === 0) return;
  const now = deps.now();
  await deps.db.celebrationMedia.updateMany(
    { _id: { $in: rows.map((r) => r._id) } },
    { $set: { status: 'deleted', deletedAt: now, updatedAt: now } },
  );
  await deleteMediaObjects(deps, rows);
}

/**
 * Inside a transaction: marks the matching rows deleted and returns them, so the caller removes their
 * objects after the commit (storage is never touched inside a transaction that may be retried).
 */
export async function markDeleted(
  db: Collections,
  filter: Filter<CelebrationMediaDoc>,
  now: Date,
  session: TxSession,
): Promise<CelebrationMediaDoc[]> {
  const rows = await db.celebrationMedia
    .find({ status: { $ne: 'deleted' }, ...filter }, { session })
    .toArray();
  if (rows.length > 0) {
    await db.celebrationMedia.updateMany(
      { _id: { $in: rows.map((r) => r._id) } },
      { $set: { status: 'deleted', deletedAt: now, updatedAt: now } },
      { session },
    );
  }
  return rows;
}

/** Rows that count: ready ones, and pending ones whose upload could still land. */
export function countingFilter(now: Date, uploadUrlTtlSeconds: number): Filter<CelebrationMediaDoc> {
  const cutoff = new Date(now.getTime() - (uploadUrlTtlSeconds + PENDING_GRACE_SECONDS) * 1000);
  return { $or: [{ status: 'ready' }, { status: 'pending', createdAt: { $gt: cutoff } }] };
}

/** Uploaded bytes of a celebration: ready uploads plus thumbs, and pending uploads while pending. */
export async function storageUsed(
  db: Collections,
  celebrationId: ObjectId,
  now: Date,
  uploadUrlTtlSeconds: number,
  session?: TxSession,
): Promise<number> {
  const [row] = await db.celebrationMedia
    .aggregate<{ total: number }>(
      [
        { $match: { celebrationId, kind: 'upload', ...countingFilter(now, uploadUrlTtlSeconds) } },
        {
          $group: {
            _id: null,
            total: { $sum: { $add: [{ $ifNull: ['$sizeBytes', 0] }, { $ifNull: ['$thumbSizeBytes', 0] }] } },
          },
        },
      ],
      { session },
    )
    .toArray();
  return row?.total ?? 0;
}

/** A 7-day signed GET URL (public pages are cached for minutes; the URL outlives the cache). */
export async function signedMediaUrl(
  storage: Pick<StorageService, 'presignDownload'>,
  key: string,
): Promise<string> {
  return (await storage.presignDownload(key, MEDIA_URL_TTL_SECONDS)).url;
}
