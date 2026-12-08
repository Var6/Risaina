import { type AnyBulkWriteOperation, type Filter, ObjectId } from 'mongodb';
import type { Collections } from '../../db/collections.js';
import type { TxSession } from '../../db/transactions.js';
import type { ContributionDoc, ContributionStatus, GiftGoalDoc } from '../../db/types.js';
import { errors } from '../../lib/errors.js';
import { MAX_GIFT_GOALS } from './gift-schemas.js';

const GOAL_SORT = { order: 1, _id: 1 } as const;

/** Opaque cursor of the owner's pledge list = base64url(JSON [createdAtIso, idHex]). */
export function encodePledgeCursor(p: Pick<ContributionDoc, 'createdAt' | '_id'>): string {
  return Buffer.from(JSON.stringify([p.createdAt.toISOString(), p._id.toHexString()]), 'utf8').toString(
    'base64url',
  );
}

function decodePledgeCursor(raw: string): { createdAt: Date; id: ObjectId } {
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

/** Per goal (null = General gift) and status: how many pledges and their sum. */
export interface PledgeTotalsRow {
  goalId: ObjectId | null;
  status: string;
  count: number;
  paise: number;
}

/**
 * Gift goals and pledges (stage 7). Methods that take a session run inside the caller's transaction
 * when there is one (session undefined: no transaction, see db/transactions.ts).
 */
export class GiftRepo {
  constructor(private readonly db: Collections) {}

  // --- goals -----------------------------------------------------------------------------------

  async insertGoal(doc: GiftGoalDoc): Promise<void> {
    await this.db.giftGoals.insertOne(doc);
  }

  countGoals(celebrationId: ObjectId): Promise<number> {
    return this.db.giftGoals.countDocuments({ celebrationId });
  }

  listGoals(celebrationId: ObjectId): Promise<GiftGoalDoc[]> {
    return this.db.giftGoals
      .find({ celebrationId })
      .sort(GOAL_SORT)
      .limit(MAX_GIFT_GOALS * 2)
      .toArray();
  }

  /** What the public page shows: active and closed goals (hidden and any later status are left out). */
  listPublicGoals(celebrationId: ObjectId): Promise<GiftGoalDoc[]> {
    return this.db.giftGoals
      .find({ celebrationId, status: { $in: ['active', 'closed'] } })
      .sort(GOAL_SORT)
      .limit(MAX_GIFT_GOALS * 2)
      .toArray();
  }

  findGoal(id: ObjectId, celebrationId: ObjectId, session?: TxSession): Promise<GiftGoalDoc | null> {
    return this.db.giftGoals.findOne({ _id: id, celebrationId }, { session });
  }

  findGoals(ids: ObjectId[]): Promise<GiftGoalDoc[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db.giftGoals.find({ _id: { $in: ids } }).toArray();
  }

  async nextOrder(celebrationId: ObjectId): Promise<number> {
    const last = await this.db.giftGoals.findOne(
      { celebrationId },
      { sort: { order: -1 }, projection: { order: 1 } },
    );
    return last ? last.order + 1 : 0;
  }

  /** Compare-and-set on `version` (+1). null when nothing matched (the caller reads again to tell why). */
  patchGoalAtVersion(
    id: ObjectId,
    celebrationId: ObjectId,
    version: number,
    set: Partial<GiftGoalDoc>,
  ): Promise<GiftGoalDoc | null> {
    return this.db.giftGoals.findOneAndUpdate(
      { _id: id, celebrationId, version },
      { $set: set, $inc: { version: 1 } },
      { returnDocument: 'after' },
    );
  }

  async setOrder(
    celebrationId: ObjectId,
    ordered: { id: ObjectId; order: number }[],
    now: Date,
    actor: ObjectId,
  ): Promise<void> {
    const ops: AnyBulkWriteOperation<GiftGoalDoc>[] = ordered.map(({ id, order }) => ({
      updateOne: {
        filter: { _id: id, celebrationId, order: { $ne: order } },
        update: { $set: { order, updatedAt: now, updatedBy: actor } },
      },
    }));
    if (ops.length > 0) await this.db.giftGoals.bulkWrite(ops, { ordered: false });
  }

  /**
   * Step 1 of a pledge on a goal: touches the goal only while it is active, inside the pledge's
   * transaction. That write makes the pledge conflict with a concurrent close or delete of the goal,
   * so a pledge never lands on a goal that was closed or deleted at the same moment. null when the
   * goal is not active (or does not exist).
   */
  touchActiveGoal(
    id: ObjectId,
    celebrationId: ObjectId,
    now: Date,
    session: TxSession,
  ): Promise<GiftGoalDoc | null> {
    return this.db.giftGoals.findOneAndUpdate(
      { _id: id, celebrationId, status: 'active' },
      { $set: { lastPledgeAt: now } },
      { session, returnDocument: 'after' },
    );
  }

  /** Moves a goal's confirmedPaise, inside the transaction that changes a pledge's status. */
  async addConfirmed(goalId: ObjectId, deltaPaise: number, session: TxSession): Promise<void> {
    await this.db.giftGoals.updateOne({ _id: goalId }, { $inc: { confirmedPaise: deltaPaise } }, { session });
  }

  async deleteGoal(id: ObjectId, celebrationId: ObjectId, session: TxSession): Promise<boolean> {
    const res = await this.db.giftGoals.deleteOne({ _id: id, celebrationId }, { session });
    return res.deletedCount === 1;
  }

  async goalsByCelebration(celebrationIds: ObjectId[]): Promise<Map<string, GiftGoalDoc[]>> {
    const rows = await this.db.giftGoals
      .find({ celebrationId: { $in: celebrationIds } })
      .sort({ celebrationId: 1, ...GOAL_SORT })
      .toArray();
    return byCelebrationId(rows);
  }

  // --- pledges ---------------------------------------------------------------------------------

  async insertPledge(doc: ContributionDoc, session: TxSession): Promise<void> {
    await this.db.contributions.insertOne(doc, { session });
  }

  countPledges(celebrationId: ObjectId): Promise<number> {
    return this.db.contributions.countDocuments({ celebrationId });
  }

  /** Pledges of a goal, any status (goal delete is refused while there are any). */
  countForGoal(goalId: ObjectId, session: TxSession): Promise<number> {
    return this.db.contributions.countDocuments({ goalId }, { session });
  }

  findByIdempotencyKey(celebrationId: ObjectId, idempotencyKey: string): Promise<ContributionDoc | null> {
    return this.db.contributions.findOne({ celebrationId, idempotencyKey });
  }

  findByManageTokenHash(hash: string): Promise<ContributionDoc | null> {
    return this.db.contributions.findOne({ manageTokenHash: hash });
  }

  findPledge(id: ObjectId, celebrationId: ObjectId, session?: TxSession): Promise<ContributionDoc | null> {
    return this.db.contributions.findOne({ _id: id, celebrationId }, { session });
  }

  /**
   * Changes a pledge's status only while it still has the status and version the caller read, in one
   * atomic update (+1 version). null when it changed meanwhile, so two racing changes can never both
   * move the goal's counter.
   */
  moveStatus(
    p: Pick<ContributionDoc, '_id' | 'status' | 'version'>,
    set: Pick<ContributionDoc, 'status' | 'updatedAt'> & Partial<ContributionDoc>,
    session: TxSession,
  ): Promise<ContributionDoc | null> {
    return this.db.contributions.findOneAndUpdate(
      { _id: p._id, status: p.status, version: p.version },
      { $set: set, $inc: { version: 1 } },
      { session, returnDocument: 'after' },
    );
  }

  /** Every pledge of a site by any of these manage token hashes or guests, oldest first. */
  ofVisitor(celebrationId: ObjectId, hashes: string[], guestIds: ObjectId[]): Promise<ContributionDoc[]> {
    const or: Filter<ContributionDoc>[] = [];
    if (hashes.length > 0) or.push({ manageTokenHash: { $in: hashes } });
    if (guestIds.length > 0) or.push({ guestId: { $in: guestIds } });
    if (or.length === 0) return Promise.resolve([]);
    return this.db.contributions
      .find({ celebrationId, $or: or })
      .sort({ createdAt: 1, _id: 1 })
      .limit(500)
      .toArray();
  }

  /** Newest first; `limit + 1` rows so the caller can tell if more follow. */
  page(
    celebrationId: ObjectId,
    limit: number,
    opts: {
      goalId?: ObjectId | null | undefined; // null = General gifts only
      status?: ContributionStatus | undefined;
      cursor?: string | undefined;
    },
  ): Promise<ContributionDoc[]> {
    const and: Filter<ContributionDoc>[] = [{ celebrationId }];
    if (opts.goalId !== undefined) and.push({ goalId: opts.goalId });
    if (opts.status) and.push({ status: opts.status });
    if (opts.cursor) {
      const c = decodePledgeCursor(opts.cursor);
      and.push({
        $or: [{ createdAt: { $lt: c.createdAt } }, { createdAt: c.createdAt, _id: { $lt: c.id } }],
      });
    }
    return this.db.contributions
      .find(and.length === 1 ? and[0]! : { $and: and })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .toArray();
  }

  /** Every pledge of a site, oldest first (CSV). */
  allOf(celebrationId: ObjectId): Promise<ContributionDoc[]> {
    return this.db.contributions.find({ celebrationId }).sort({ createdAt: 1, _id: 1 }).toArray();
  }

  /** Count and sum per goal and status (summary). */
  async totals(celebrationId: ObjectId): Promise<PledgeTotalsRow[]> {
    const rows = await this.db.contributions
      .aggregate<{ _id: { goalId: ObjectId | null; status: string }; count: number; paise: number }>([
        { $match: { celebrationId } },
        {
          $group: {
            _id: { goalId: '$goalId', status: '$status' },
            count: { $sum: 1 },
            paise: { $sum: '$amountPaise' },
          },
        },
      ])
      .toArray();
    return rows.map((r) => ({
      goalId: r._id.goalId ?? null,
      status: r._id.status,
      count: r.count,
      paise: r.paise,
    }));
  }

  /** A deleted guest's pledges stay for the couple, without the guest (inside the guest delete). */
  async detachGuest(
    guestId: ObjectId,
    celebrationId: ObjectId,
    now: Date,
    session: TxSession,
  ): Promise<void> {
    await this.db.contributions.updateMany(
      { guestId, celebrationId },
      { $set: { guestId: null, updatedAt: now } },
      { session },
    );
  }

  async pledgesByCelebration(celebrationIds: ObjectId[]): Promise<Map<string, ContributionDoc[]>> {
    const rows = await this.db.contributions
      .find({ celebrationId: { $in: celebrationIds } })
      .sort({ celebrationId: 1, createdAt: 1, _id: 1 })
      .toArray();
    return byCelebrationId(rows);
  }
}
