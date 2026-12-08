import type { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import type { CelebrationDoc } from '../../db/types.js';
import type { PushData } from '../../services/push/types.js';

/** At most one "new money gift" push per celebration in this window; later pledges inside it coalesce. */
export const GIFT_PUSH_COALESCE_MS = 10 * 60 * 1000;

/** The push's `type`. The app shows WEDDING_GIFT_PUSH_TEXT and opens the Wedding website screen on a tap. */
export const WEDDING_GIFT_PUSH_TYPE = 'wedding.gift';

/**
 * The notification the app shows for this push (stage 9 contract), word for word. It is NOT in the
 * payload: like every other push, the data carries no text, only what the app needs to route a tap.
 * It names no guest and no amount.
 */
export const WEDDING_GIFT_PUSH_TEXT =
  'A money gift was recorded on your wedding website. Check your UPI app, then confirm it.';

export type GiftPushOutcome =
  | 'sent'
  | 'push_disabled'
  | 'coalesced'
  | 'no_recipients'
  | 'no_tokens'
  | 'failed';

/**
 * Stage 9: tells the couple's phones (the owner's and the active partner's) that a new pledge was
 * recorded. Content-free, like every push: the data is a route hint only
 * `{ type: 'wedding.gift', eventId: 'wedding-gift-<id>', coupleId: '', seq: '0', pr: 'h', celebrationId }`,
 * never a name, an amount or a message. It follows `test.push`'s shape (sent straight to the phones, not
 * through the couple events outbox): a celebration may belong to an unpaired owner, and both members
 * must be told, while the outbox only pushes the other member of a couple.
 *
 * Coalescing: one conditional update on celebration.lastGiftPushAt claims the 10-minute window, so
 * concurrent pledges send one push. A recipient who turned notifications off gets nothing (the push
 * would only end in a notification). The caller runs this in the background: a failure here never
 * fails the pledge.
 */
export class GiftPushNotifier {
  constructor(private readonly ctx: AppContext) {}

  async pledgeRecorded(celebration: Pick<CelebrationDoc, '_id' | 'ownerUserId'>): Promise<GiftPushOutcome> {
    if (!this.ctx.push.enabled) return 'push_disabled';
    const now = this.ctx.now();
    const claimed = await this.ctx.db.celebrations.updateOne(
      {
        _id: celebration._id,
        $or: [
          { lastGiftPushAt: null }, // also matches a document without the field
          { lastGiftPushAt: { $lte: new Date(now.getTime() - GIFT_PUSH_COALESCE_MS) } },
        ],
      },
      // Not a couple edit: version and updatedAt stay, so nobody's expectedVersion goes stale.
      { $set: { lastGiftPushAt: now } },
    );
    if (claimed.modifiedCount !== 1) return 'coalesced';

    const recipients = await this.recipients(celebration.ownerUserId);
    if (recipients.length === 0) return 'no_recipients';
    const tokens = (
      await this.ctx.db.deviceTokens
        .find({ userId: { $in: recipients } }, { projection: { token: 1 } })
        .toArray()
    ).map((d) => d.token);
    if (tokens.length === 0) return 'no_tokens';

    const data: PushData = {
      type: WEDDING_GIFT_PUSH_TYPE,
      eventId: `wedding-gift-${celebration._id.toHexString()}-${now.getTime()}`,
      coupleId: '',
      seq: '0',
      pr: 'h',
      celebrationId: celebration._id.toHexString(),
    };
    const result = await this.ctx.push.send(tokens, data, { priority: 'high' });
    if (result.unregisteredTokens.length > 0) {
      await this.ctx.db.deviceTokens.deleteMany({ token: { $in: result.unregisteredTokens } });
    }
    if (result.acceptedTokens.length > 0) {
      // Delivery health (GET /devices/health), as the outbox records it.
      await this.ctx.db.deviceTokens.updateMany(
        { token: { $in: result.acceptedTokens } },
        { $set: { lastPushSentAt: now, lastPushSentPriority: 'high' } },
      );
    }
    return result.successCount > 0 ? 'sent' : 'failed';
  }

  /** The owner and their active-couple partner, when the account exists and has notifications on. */
  private async recipients(ownerUserId: ObjectId): Promise<ObjectId[]> {
    const owner = await this.ctx.db.users.findOne(
      { _id: ownerUserId, deletedAt: null },
      { projection: { activeCoupleId: 1 } },
    );
    if (!owner) return [];
    const ids: ObjectId[] = [ownerUserId];
    if (owner.activeCoupleId) {
      const couple = await this.ctx.db.couples.findOne(
        { _id: owner.activeCoupleId, status: 'active', memberIds: ownerUserId },
        { projection: { memberIds: 1 } },
      );
      const partner = couple?.memberIds.find((m) => !m.equals(ownerUserId));
      if (partner) ids.push(partner);
    }
    const users = await this.ctx.db.users
      .find({ _id: { $in: ids }, deletedAt: null }, { projection: { preferences: 1 } })
      .toArray();
    return users.filter((u) => u.preferences?.notificationsEnabled !== false).map((u) => u._id);
  }
}
