import { type AnyBulkWriteOperation, type Filter, ObjectId } from 'mongodb';
import type { Collections } from '../../db/collections.js';
import type { TxSession } from '../../db/transactions.js';
import type { RegistryItemDoc, ReservationDoc, ReservationStatus } from '../../db/types.js';
import { errors } from '../../lib/errors.js';
import { MAX_REGISTRY_ITEMS } from './registry-schemas.js';

/** The registry in the couple's order (then creation, for a stable order). */
const ITEM_SORT = { order: 1, _id: 1 } as const;

/** Opaque cursor of the owner's reservation list = base64url(JSON [createdAtIso, idHex]). */
export function encodeReservationCursor(r: Pick<ReservationDoc, 'createdAt' | '_id'>): string {
  return Buffer.from(JSON.stringify([r.createdAt.toISOString(), r._id.toHexString()]), 'utf8').toString(
    'base64url',
  );
}

function decodeReservationCursor(raw: string): { createdAt: Date; id: ObjectId } {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string' &&
      /^[a-f0-9]{24}$/.test(parsed[1])
    ) {
      const createdAt = new Date(parsed[0]);
      if (!Number.isNaN(createdAt.getTime())) return { createdAt, id: new ObjectId(parsed[1]) };
    }
  } catch {
    // fall through
  }
  throw errors.validation('Invalid cursor', [{ path: '/cursor', message: 'invalid cursor' }]);
}

/** Groups rows by celebration id (export). */
function byCelebrationId<T extends { celebrationId: ObjectId }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = row.celebrationId.toHexString();
    const list = map.get(k);
    if (list) list.push(row);
    else map.set(k, [row]);
  }
  return map;
}

/**
 * Registry items and reservations (stage 6). Every method that takes a session runs inside the
 * caller's transaction when there is one (session undefined: no transaction, see db/transactions.ts).
 */
export class RegistryRepo {
  constructor(private readonly db: Collections) {}

  // --- items -----------------------------------------------------------------------------------

  async insertItem(doc: RegistryItemDoc): Promise<void> {
    await this.db.registryItems.insertOne(doc);
  }

  countItems(celebrationId: ObjectId): Promise<number> {
    return this.db.registryItems.countDocuments({ celebrationId });
  }

  /** Every item, hidden ones included, in order (at most 300). */
  listItems(celebrationId: ObjectId): Promise<RegistryItemDoc[]> {
    return this.db.registryItems
      .find({ celebrationId })
      .sort(ITEM_SORT)
      .limit(MAX_REGISTRY_ITEMS * 2)
      .toArray();
  }

  /** What the public list shows: items that are not hidden (a later status is not shown either). */
  listVisibleItems(celebrationId: ObjectId): Promise<RegistryItemDoc[]> {
    return this.db.registryItems
      .find({ celebrationId, status: 'available' })
      .sort(ITEM_SORT)
      .limit(MAX_REGISTRY_ITEMS * 2)
      .toArray();
  }

  findItem(id: ObjectId, celebrationId: ObjectId, session?: TxSession): Promise<RegistryItemDoc | null> {
    return this.db.registryItems.findOne({ _id: id, celebrationId }, { session });
  }

  /** Several items by id (names for reservation lists). */
  findItems(ids: ObjectId[]): Promise<RegistryItemDoc[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db.registryItems.find({ _id: { $in: ids } }).toArray();
  }

  /** The next position: one after the last item (0 for the first). */
  async nextOrder(celebrationId: ObjectId): Promise<number> {
    const last = await this.db.registryItems.findOne(
      { celebrationId },
      { sort: { order: -1 }, projection: { order: 1 } },
    );
    return last ? last.order + 1 : 0;
  }

  /**
   * Compare-and-set on `version` (+1). With `minRequired`, it also only matches while
   * quantityReserved ≤ that value, so a reservation landing in between can never leave an item with
   * more reserved than required. null when nothing matched (the caller reads again to tell why).
   */
  patchItemAtVersion(
    id: ObjectId,
    celebrationId: ObjectId,
    version: number,
    set: Partial<RegistryItemDoc>,
    newRequired?: number,
  ): Promise<RegistryItemDoc | null> {
    const filter: Filter<RegistryItemDoc> = { _id: id, celebrationId, version };
    if (newRequired !== undefined) filter.quantityReserved = { $lte: newRequired };
    return this.db.registryItems.findOneAndUpdate(
      filter,
      { $set: set, $inc: { version: 1 } },
      { returnDocument: 'after' },
    );
  }

  /** Writes each item's position; items already in place are left untouched. */
  async setOrder(
    celebrationId: ObjectId,
    ordered: { id: ObjectId; order: number }[],
    now: Date,
    actor: ObjectId,
  ): Promise<void> {
    const ops: AnyBulkWriteOperation<RegistryItemDoc>[] = ordered.map(({ id, order }) => ({
      updateOne: {
        filter: { _id: id, celebrationId, order: { $ne: order } },
        update: { $set: { order, updatedAt: now, updatedBy: actor } },
      },
    }));
    if (ops.length > 0) await this.db.registryItems.bulkWrite(ops, { ordered: false });
  }

  /**
   * Step 1 of a reservation (the lock): takes `quantity` units only while the item is available and
   * that many are left, in one atomic update. null when not (unknown, hidden or not enough left).
   */
  takeUnits(
    itemId: ObjectId,
    celebrationId: ObjectId,
    quantity: number,
    session: TxSession,
  ): Promise<RegistryItemDoc | null> {
    return this.db.registryItems.findOneAndUpdate(
      {
        _id: itemId,
        celebrationId,
        status: 'available',
        $expr: { $lte: [{ $add: ['$quantityReserved', quantity] }, '$quantityRequired'] },
      },
      { $inc: { quantityReserved: quantity } },
      { session, returnDocument: 'after' },
    );
  }

  /** A cancelled reservation's units go back. */
  async releaseUnits(itemId: ObjectId, quantity: number, session: TxSession): Promise<void> {
    await this.db.registryItems.updateOne(
      { _id: itemId },
      { $inc: { quantityReserved: -quantity } },
      { session },
    );
  }

  /** A delivered reservation's units count as delivered (they stay reserved). */
  async addDelivered(itemId: ObjectId, quantity: number, session: TxSession): Promise<void> {
    await this.db.registryItems.updateOne(
      { _id: itemId },
      { $inc: { quantityDelivered: quantity } },
      { session },
    );
  }

  async deleteItem(id: ObjectId, celebrationId: ObjectId, session: TxSession): Promise<boolean> {
    const res = await this.db.registryItems.deleteOne({ _id: id, celebrationId }, { session });
    return res.deletedCount === 1;
  }

  /** Items of several celebrations (export), in order, grouped by celebration id. */
  async itemsByCelebration(celebrationIds: ObjectId[]): Promise<Map<string, RegistryItemDoc[]>> {
    const rows = await this.db.registryItems
      .find({ celebrationId: { $in: celebrationIds } })
      .sort({ celebrationId: 1, ...ITEM_SORT })
      .toArray();
    return byCelebrationId(rows);
  }

  // --- reservations ----------------------------------------------------------------------------

  async insertReservation(doc: ReservationDoc, session: TxSession): Promise<void> {
    await this.db.reservations.insertOne(doc, { session });
  }

  findByIdempotencyKey(celebrationId: ObjectId, idempotencyKey: string): Promise<ReservationDoc | null> {
    return this.db.reservations.findOne({ celebrationId, idempotencyKey });
  }

  findByManageTokenHash(hash: string): Promise<ReservationDoc | null> {
    return this.db.reservations.findOne({ manageTokenHash: hash });
  }

  findReservation(
    id: ObjectId,
    celebrationId: ObjectId,
    session?: TxSession,
  ): Promise<ReservationDoc | null> {
    return this.db.reservations.findOne({ _id: id, celebrationId }, { session });
  }

  /** Units of an item a guest holds across their active reservations. */
  async activeQuantity(itemId: ObjectId, guestId: ObjectId, session: TxSession): Promise<number> {
    const rows = await this.db.reservations
      .find({ itemId, status: 'active', guestId }, { session, projection: { quantity: 1 } })
      .toArray();
    return rows.reduce((sum, r) => sum + r.quantity, 0);
  }

  /** The item's active reservations (item delete). */
  activeForItem(itemId: ObjectId, session: TxSession): Promise<ReservationDoc[]> {
    return this.db.reservations.find({ itemId, status: 'active' }, { session }).toArray();
  }

  /** The guest's active reservations (guest delete). */
  activeForGuest(guestId: ObjectId, celebrationId: ObjectId, session: TxSession): Promise<ReservationDoc[]> {
    return this.db.reservations.find({ guestId, celebrationId, status: 'active' }, { session }).toArray();
  }

  /**
   * Moves an ACTIVE reservation to another status in one atomic update: null when it is not active
   * (or does not exist), so a second cancel or a cancel racing a delivery changes nothing.
   */
  leaveActive(
    filter: Filter<ReservationDoc>,
    set: Partial<ReservationDoc>,
    session: TxSession,
  ): Promise<ReservationDoc | null> {
    return this.db.reservations.findOneAndUpdate(
      { ...filter, status: 'active' },
      { $set: set },
      { session, returnDocument: 'after' },
    );
  }

  async deleteForItem(itemId: ObjectId, celebrationId: ObjectId, session: TxSession): Promise<void> {
    await this.db.reservations.deleteMany({ itemId, celebrationId }, { session });
  }

  /** Active reservations of a site, by any of these manage token hashes or guests, oldest first. */
  activeOfVisitor(
    celebrationId: ObjectId,
    hashes: string[],
    guestIds: ObjectId[],
  ): Promise<ReservationDoc[]> {
    const or: Filter<ReservationDoc>[] = [];
    if (hashes.length > 0) or.push({ manageTokenHash: { $in: hashes } });
    if (guestIds.length > 0) or.push({ guestId: { $in: guestIds } });
    if (or.length === 0) return Promise.resolve([]);
    return this.db.reservations
      .find({ celebrationId, status: 'active', $or: or })
      .sort({ createdAt: 1, _id: 1 })
      .toArray();
  }

  /** Newest first; `limit + 1` rows so the caller can tell if more follow. */
  page(
    celebrationId: ObjectId,
    limit: number,
    opts: {
      itemId?: ObjectId | undefined;
      status?: ReservationStatus | undefined;
      cursor?: string | undefined;
    },
  ): Promise<ReservationDoc[]> {
    const and: Filter<ReservationDoc>[] = [{ celebrationId }];
    if (opts.itemId) and.push({ itemId: opts.itemId });
    if (opts.status) and.push({ status: opts.status });
    if (opts.cursor) {
      const c = decodeReservationCursor(opts.cursor);
      and.push({
        $or: [{ createdAt: { $lt: c.createdAt } }, { createdAt: c.createdAt, _id: { $lt: c.id } }],
      });
    }
    return this.db.reservations
      .find(and.length === 1 ? and[0]! : { $and: and })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .toArray();
  }

  /** Reservations of several celebrations (export), oldest first, grouped by celebration id. */
  async reservationsByCelebration(celebrationIds: ObjectId[]): Promise<Map<string, ReservationDoc[]>> {
    const rows = await this.db.reservations
      .find({ celebrationId: { $in: celebrationIds } })
      .sort({ celebrationId: 1, createdAt: 1, _id: 1 })
      .toArray();
    return byCelebrationId(rows);
  }
}
