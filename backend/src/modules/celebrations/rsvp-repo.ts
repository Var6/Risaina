import { type Filter, ObjectId } from 'mongodb';
import type { Collections } from '../../db/collections.js';
import type { TxSession } from '../../db/transactions.js';
import type { GiftIntent, RsvpDoc, RsvpStatus, RsvpVia } from '../../db/types.js';
import { errors } from '../../lib/errors.js';
import { isDuplicateKey } from '../auth/service.js';

export interface RsvpAnswer {
  status: RsvpStatus;
  partySize: number;
  giftIntent: GiftIntent;
  message: string | null;
  dietary: string | null;
}

export function encodeRsvpCursor(r: Pick<RsvpDoc, '_id'>): string {
  return r._id.toHexString();
}

function decodeRsvpCursor(raw: string): ObjectId {
  if (/^[a-f0-9]{24}$/.test(raw)) return new ObjectId(raw);
  throw errors.validation('Invalid cursor', [{ path: '/cursor', message: 'invalid cursor' }]);
}

export class RsvpRepo {
  constructor(private readonly db: Collections) {}

  /**
   * One guest's answer for one event, created or replaced (unique {eventId, guestId}). Two first
   * answers at the same moment both try to insert; the one that loses on the unique index is
   * applied again as a plain update of the row the other created, so neither fails.
   */
  async upsert(
    key: { celebrationId: ObjectId; eventId: ObjectId; guestId: ObjectId },
    answer: RsvpAnswer,
    via: RsvpVia,
    now: Date,
  ): Promise<RsvpDoc> {
    const filter = { eventId: key.eventId, guestId: key.guestId };
    const update = {
      $set: { celebrationId: key.celebrationId, ...answer, via, updatedAt: now },
      $setOnInsert: { respondedAt: now },
      $inc: { version: 1 },
    };
    try {
      const doc = await this.db.rsvps.findOneAndUpdate(filter, update, {
        upsert: true,
        returnDocument: 'after',
      });
      if (doc) return doc;
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
    }
    const doc = await this.db.rsvps.findOneAndUpdate(filter, update, { returnDocument: 'after' });
    if (!doc) throw errors.conflict('The reply is being changed at the same time; try again');
    return doc;
  }

  forGuest(guestId: ObjectId): Promise<RsvpDoc[]> {
    return this.db.rsvps.find({ guestId }).toArray();
  }

  /** Every answer of a celebration (stats, CSV), only the fields asked for. */
  allOf(celebrationId: ObjectId): Promise<RsvpDoc[]> {
    return this.db.rsvps.find({ celebrationId }).toArray();
  }

  /** Newest first answer first; `limit + 1` rows so the caller can tell if more follow. */
  page(
    celebrationId: ObjectId,
    limit: number,
    opts: { eventId?: ObjectId | undefined; status?: string | undefined; cursor?: string | undefined },
  ): Promise<RsvpDoc[]> {
    const filter: Filter<RsvpDoc> = { celebrationId };
    if (opts.eventId) filter.eventId = opts.eventId;
    if (opts.status) filter.status = opts.status as RsvpStatus;
    if (opts.cursor) filter._id = { $lt: decodeRsvpCursor(opts.cursor) };
    return this.db.rsvps
      .find(filter)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .toArray();
  }

  async delete(id: ObjectId, celebrationId: ObjectId): Promise<boolean> {
    const res = await this.db.rsvps.deleteOne({ _id: id, celebrationId });
    return res.deletedCount === 1;
  }

  async deleteForGuest(guestId: ObjectId, celebrationId: ObjectId, session?: TxSession): Promise<void> {
    await this.db.rsvps.deleteMany({ celebrationId, guestId }, { session });
  }

  /** Answers of several celebrations (export), grouped by celebration id, oldest first. */
  async byCelebration(celebrationIds: ObjectId[]): Promise<Map<string, RsvpDoc[]>> {
    const rows = await this.db.rsvps
      .find({ celebrationId: { $in: celebrationIds } })
      .sort({ celebrationId: 1, _id: 1 })
      .toArray();
    const map = new Map<string, RsvpDoc[]>();
    for (const row of rows) {
      const k = row.celebrationId.toHexString();
      const list = map.get(k);
      if (list) list.push(row);
      else map.set(k, [row]);
    }
    return map;
  }
}
