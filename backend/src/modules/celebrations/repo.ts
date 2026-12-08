import type { AnyBulkWriteOperation, ObjectId } from 'mongodb';
import type { Collections } from '../../db/collections.js';
import type { CelebrationDoc, CelebrationEventDoc } from '../../db/types.js';
import type { StorageService } from '../../services/storage/types.js';
import { mediaObjectKeys } from './media-store.js';
import { MAX_CELEBRATIONS_PER_OWNER, MAX_EVENTS_PER_CELEBRATION } from './schemas.js';
import { numberedVariantsPattern } from './slugs.js';

/** Events of a celebration: by `order`, then `startsAt` (then creation, for a stable order). */
const EVENT_SORT = { order: 1, startsAt: 1, _id: 1 } as const;

export class CelebrationRepo {
  constructor(private readonly db: Collections) {}

  // --- celebrations ----------------------------------------------------------------------------

  async insert(doc: CelebrationDoc): Promise<void> {
    await this.db.celebrations.insertOne(doc);
  }

  countByOwner(ownerUserId: ObjectId): Promise<number> {
    return this.db.celebrations.countDocuments({ ownerUserId });
  }

  /** Newest first; each owner has at most 20, so two owners need no paging. */
  listByOwners(ownerIds: ObjectId[]): Promise<CelebrationDoc[]> {
    return this.db.celebrations
      .find({ ownerUserId: { $in: ownerIds } })
      .sort({ createdAt: -1, _id: -1 })
      .limit(MAX_CELEBRATIONS_PER_OWNER * ownerIds.length)
      .toArray();
  }

  findById(id: ObjectId): Promise<CelebrationDoc | null> {
    return this.db.celebrations.findOne({ _id: id });
  }

  findBySlug(slug: string): Promise<CelebrationDoc | null> {
    return this.db.celebrations.findOne({ slug });
  }

  async slugExists(slug: string): Promise<boolean> {
    return (await this.db.celebrations.countDocuments({ slug }, { limit: 1 })) > 0;
  }

  /** Celebration slugs equal to `base` or `base-<n>`: the ones a numbered suggestion must avoid. */
  async takenCelebrationSlugs(base: string): Promise<Set<string>> {
    const rows = await this.db.celebrations
      .find({ slug: { $regex: numberedVariantsPattern(base) } }, { projection: { slug: 1 } })
      .toArray();
    return new Set(rows.map((r) => r.slug));
  }

  /** Compare-and-set on `version` (+1): null when it changed or was deleted since it was read. */
  patchAtVersion(
    id: ObjectId,
    version: number,
    set: Partial<CelebrationDoc>,
  ): Promise<CelebrationDoc | null> {
    return this.db.celebrations.findOneAndUpdate(
      { _id: id, version },
      { $set: set, $inc: { version: 1 } },
      { returnDocument: 'after' },
    );
  }

  // --- events ----------------------------------------------------------------------------------

  async insertEvent(doc: CelebrationEventDoc): Promise<void> {
    await this.db.celebrationEvents.insertOne(doc);
  }

  countEvents(celebrationId: ObjectId): Promise<number> {
    return this.db.celebrationEvents.countDocuments({ celebrationId });
  }

  listEvents(celebrationId: ObjectId): Promise<CelebrationEventDoc[]> {
    return this.db.celebrationEvents
      .find({ celebrationId })
      .sort(EVENT_SORT)
      .limit(MAX_EVENTS_PER_CELEBRATION * 2)
      .toArray();
  }

  /** Events of several celebrations (export), grouped by celebration id. */
  async eventsByCelebration(celebrationIds: ObjectId[]): Promise<Map<string, CelebrationEventDoc[]>> {
    const rows = await this.db.celebrationEvents
      .find({ celebrationId: { $in: celebrationIds } })
      .sort({ celebrationId: 1, ...EVENT_SORT })
      .toArray();
    const map = new Map<string, CelebrationEventDoc[]>();
    for (const row of rows) {
      const key = row.celebrationId.toHexString();
      map.set(key, [...(map.get(key) ?? []), row]);
    }
    return map;
  }

  findEvent(id: ObjectId, celebrationId: ObjectId): Promise<CelebrationEventDoc | null> {
    return this.db.celebrationEvents.findOne({ _id: id, celebrationId });
  }

  findEventBySlug(celebrationId: ObjectId, slug: string): Promise<CelebrationEventDoc | null> {
    return this.db.celebrationEvents.findOne({ celebrationId, slug });
  }

  async takenEventSlugs(celebrationId: ObjectId, base: string): Promise<Set<string>> {
    const rows = await this.db.celebrationEvents
      .find({ celebrationId, slug: { $regex: numberedVariantsPattern(base) } }, { projection: { slug: 1 } })
      .toArray();
    return new Set(rows.map((r) => r.slug));
  }

  /** The next position: one after the last event (0 for the first). */
  async nextOrder(celebrationId: ObjectId): Promise<number> {
    const last = await this.db.celebrationEvents.findOne(
      { celebrationId },
      { sort: { order: -1 }, projection: { order: 1 } },
    );
    return last ? last.order + 1 : 0;
  }

  patchEventAtVersion(
    id: ObjectId,
    celebrationId: ObjectId,
    version: number,
    set: Partial<CelebrationEventDoc>,
  ): Promise<CelebrationEventDoc | null> {
    return this.db.celebrationEvents.findOneAndUpdate(
      { _id: id, celebrationId, version },
      { $set: set, $inc: { version: 1 } },
      { returnDocument: 'after' },
    );
  }

  async deleteEvent(id: ObjectId, celebrationId: ObjectId): Promise<boolean> {
    const res = await this.db.celebrationEvents.deleteOne({ _id: id, celebrationId });
    if (res.deletedCount !== 1) return false;
    // No guest keeps pointing at a deleted event (a guest left with [] is invited to all events,
    // which are public pages anyway).
    await this.db.guests.updateMany({ celebrationId, eventIds: id }, { $pull: { eventIds: id } });
    // ... and no answer either (stage 5).
    await this.db.rsvps.deleteMany({ celebrationId, eventId: id });
    return true;
  }

  /** Writes each event's position (index in `ids`); events already in place are left untouched. */
  async setOrder(
    celebrationId: ObjectId,
    ordered: { id: ObjectId; order: number }[],
    now: Date,
    actor: ObjectId,
  ): Promise<void> {
    const ops: AnyBulkWriteOperation<CelebrationEventDoc>[] = ordered.map(({ id, order }) => ({
      updateOne: {
        filter: { _id: id, celebrationId, order: { $ne: order } },
        update: { $set: { order, updatedAt: now, updatedBy: actor } },
      },
    }));
    if (ops.length > 0) await this.db.celebrationEvents.bulkWrite(ops, { ordered: false });
  }
}

/**
 * Deletes celebrations and everything that hangs off them. Used by DELETE /celebrations/:id and by
 * account deletion (DELETE /me). Covers events, guests (with their personal links), RSVPs, registry
 * items and reservations, gift goals and pledges, celebration media (the UPI QR, photos, PDFs and links:
 * the storage objects and thumbs too, when `storage` is given) and link checks, so one place removes a
 * site's data.
 * The celebrations go first, so their public pages disappear before the rest is cleaned up.
 */
export async function deleteCelebrationsCascade(
  db: Collections,
  celebrationIds: ObjectId[],
  storage?: Pick<StorageService, 'delete'>,
): Promise<void> {
  if (celebrationIds.length === 0) return;
  await db.celebrations.deleteMany({ _id: { $in: celebrationIds } });
  await db.celebrationEvents.deleteMany({ celebrationId: { $in: celebrationIds } });
  await db.guests.deleteMany({ celebrationId: { $in: celebrationIds } });
  await db.rsvps.deleteMany({ celebrationId: { $in: celebrationIds } });
  await db.registryItems.deleteMany({ celebrationId: { $in: celebrationIds } });
  await db.reservations.deleteMany({ celebrationId: { $in: celebrationIds } });
  await db.giftGoals.deleteMany({ celebrationId: { $in: celebrationIds } });
  await db.contributions.deleteMany({ celebrationId: { $in: celebrationIds } });
  if (storage) {
    const uploads = await db.celebrationMedia
      .find(
        { celebrationId: { $in: celebrationIds }, objectDeleted: false },
        { projection: { r2Key: 1, thumbR2Key: 1 } },
      )
      .toArray();
    for (const m of uploads) {
      // Best effort: storage deletes are idempotent, and a failure must not keep the site's data alive.
      // Thumbs too (stage 10); external links own no object.
      for (const key of mediaObjectKeys(m)) await storage.delete(key).catch(() => undefined);
    }
  }
  await db.celebrationMedia.deleteMany({ celebrationId: { $in: celebrationIds } });
  await db.linkChecks.deleteMany({ celebrationId: { $in: celebrationIds } });
}

/** Account deletion: the user's OWN celebrations go with the account (they hold guest data later). */
export async function deleteCelebrationsOwnedBy(
  db: Collections,
  ownerUserId: ObjectId,
  storage?: Pick<StorageService, 'delete'>,
): Promise<void> {
  const owned = await db.celebrations.find({ ownerUserId }, { projection: { _id: 1 } }).toArray();
  await deleteCelebrationsCascade(
    db,
    owned.map((c) => c._id),
    storage,
  );
}
