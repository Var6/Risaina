import { type Filter, ObjectId } from 'mongodb';
import type { Collections } from '../../db/collections.js';
import type { TxSession } from '../../db/transactions.js';
import type { GuestDoc } from '../../db/types.js';
import { errors } from '../../lib/errors.js';

/** Names sort and compare without case ("asha" next to "Asha"); ties by _id for a stable order. */
const NAME_COLLATION = { locale: 'en', strength: 2 } as const;
const NAME_SORT = { name: 1, _id: 1 } as const;

/** Opaque cursor of the guest list = base64url(JSON [name, idHex]) of the last guest on the page. */
export function encodeGuestCursor(g: Pick<GuestDoc, 'name' | '_id'>): string {
  return Buffer.from(JSON.stringify([g.name, g._id.toHexString()]), 'utf8').toString('base64url');
}

function decodeGuestCursor(raw: string): { name: string; id: ObjectId } {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string' &&
      /^[a-f0-9]{24}$/.test(parsed[1])
    ) {
      return { name: parsed[0], id: new ObjectId(parsed[1]) };
    }
  } catch {
    // fall through
  }
  throw errors.validation('Invalid cursor', [{ path: '/cursor', message: 'invalid cursor' }]);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class GuestRepo {
  constructor(private readonly db: Collections) {}

  async insert(doc: GuestDoc): Promise<void> {
    await this.db.guests.insertOne(doc);
  }

  count(celebrationId: ObjectId): Promise<number> {
    return this.db.guests.countDocuments({ celebrationId });
  }

  /** One page by name (case-insensitive), `limit + 1` rows so the caller can tell if more follow. */
  page(celebrationId: ObjectId, limit: number, cursor?: string, q?: string): Promise<GuestDoc[]> {
    const and: Filter<GuestDoc>[] = [{ celebrationId }];
    if (q) {
      const re = new RegExp(escapeRegex(q), 'i');
      and.push({ $or: [{ name: re }, { household: re }] });
    }
    if (cursor) {
      const c = decodeGuestCursor(cursor);
      and.push({ $or: [{ name: { $gt: c.name } }, { name: c.name, _id: { $gt: c.id } }] });
    }
    return this.db.guests
      .find(and.length === 1 ? and[0]! : { $and: and }, { collation: NAME_COLLATION })
      .sort(NAME_SORT)
      .limit(limit + 1)
      .toArray();
  }

  /** Every guest of several celebrations (export), by name, grouped by celebration id. */
  async byCelebration(celebrationIds: ObjectId[]): Promise<Map<string, GuestDoc[]>> {
    const rows = await this.db.guests
      .find({ celebrationId: { $in: celebrationIds } }, { collation: NAME_COLLATION })
      .sort({ celebrationId: 1, ...NAME_SORT })
      .toArray();
    const map = new Map<string, GuestDoc[]>();
    for (const row of rows) {
      const key = row.celebrationId.toHexString();
      const list = map.get(key);
      if (list) list.push(row);
      else map.set(key, [row]);
    }
    return map;
  }

  find(id: ObjectId, celebrationId: ObjectId): Promise<GuestDoc | null> {
    return this.db.guests.findOne({ _id: id, celebrationId });
  }

  findByTokenHash(hash: string): Promise<GuestDoc | null> {
    return this.db.guests.findOne({ inviteTokenHash: hash });
  }

  /** The guest a public RSVP's response token belongs to (stage 5). */
  findByResponseTokenHash(hash: string): Promise<GuestDoc | null> {
    return this.db.guests.findOne({ responseTokenHash: hash });
  }

  async insertMany(docs: GuestDoc[]): Promise<void> {
    if (docs.length > 0) await this.db.guests.insertMany(docs, { ordered: false });
  }

  /** Every guest of a celebration with just what the duplicate checks and stats need (≤ 2,000). */
  summaries(
    celebrationId: ObjectId,
  ): Promise<Pick<GuestDoc, '_id' | 'name' | 'phone' | 'email' | 'eventIds' | 'partySizeMax'>[]> {
    return this.db.guests
      .find(
        { celebrationId },
        { projection: { _id: 1, name: 1, phone: 1, email: 1, eventIds: 1, partySizeMax: 1 } },
      )
      .sort({ createdAt: 1, _id: 1 })
      .toArray();
  }

  /** Several guests of one celebration by id. */
  findMany(ids: ObjectId[], celebrationId: ObjectId): Promise<GuestDoc[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db.guests.find({ _id: { $in: ids }, celebrationId }).toArray();
  }

  /** Compare-and-set on `version` (+1): null when it changed or was deleted since it was read. */
  patchAtVersion(
    id: ObjectId,
    celebrationId: ObjectId,
    version: number,
    set: Partial<GuestDoc>,
  ): Promise<GuestDoc | null> {
    return this.db.guests.findOneAndUpdate(
      { _id: id, celebrationId, version },
      { $set: set, $inc: { version: 1 } },
      { returnDocument: 'after' },
    );
  }

  async delete(id: ObjectId, celebrationId: ObjectId, session?: TxSession): Promise<boolean> {
    const res = await this.db.guests.deleteOne({ _id: id, celebrationId }, { session });
    return res.deletedCount === 1;
  }

  /** A new personal link replaces any old one (the old hash is overwritten, so it stops working). */
  setLink(id: ObjectId, celebrationId: ObjectId, hash: string, now: Date, actor: ObjectId) {
    return this.db.guests.findOneAndUpdate(
      { _id: id, celebrationId },
      { $set: { inviteTokenHash: hash, inviteTokenCreatedAt: now, updatedAt: now, updatedBy: actor } },
      { returnDocument: 'after' },
    );
  }

  /** Removes the personal link: the fields go away entirely (the unique index is sparse). */
  clearLink(id: ObjectId, celebrationId: ObjectId, now: Date, actor: ObjectId) {
    return this.db.guests.findOneAndUpdate(
      { _id: id, celebrationId },
      {
        $unset: { inviteTokenHash: '', inviteTokenCreatedAt: '' },
        $set: { updatedAt: now, updatedBy: actor },
      },
      { returnDocument: 'after' },
    );
  }

  /**
   * Records an open of a personal link in one atomic update: lastOpenedAt, openCount + 1, and
   * openedAt only the first time. Matches on the hash too, so a link rotated or removed meanwhile
   * records nothing (null). Does not touch `version` or `updatedAt` (it is not an edit).
   */
  recordOpen(id: ObjectId, hash: string, now: Date): Promise<GuestDoc | null> {
    return this.db.guests.findOneAndUpdate(
      { _id: id, inviteTokenHash: hash },
      [
        {
          $set: {
            lastOpenedAt: now,
            openCount: { $add: [{ $ifNull: ['$openCount', 0] }, 1] },
            openedAt: { $ifNull: ['$openedAt', now] },
          },
        },
      ],
      { returnDocument: 'after' },
    );
  }
}
