import { ObjectId } from 'mongodb';
import type { Collections } from '../../db/collections.js';
import type { CelebrationDoc } from '../../db/types.js';
import { errors } from '../../lib/errors.js';

export type CelebrationRole = 'owner' | 'partner';

/** Whose celebrations a user may manage: their own, and their active-couple partner's. */
export interface ManagerScope {
  me: ObjectId;
  partnerId: ObjectId | null;
  /** [me] or [me, partner]: the owners whose celebrations the user may manage. */
  ownerIds: ObjectId[];
}

export interface ManagedCelebration {
  celebration: CelebrationDoc;
  role: CelebrationRole;
  scope: ManagerScope;
}

/**
 * The access rule of the events and registry module (decision D4), shared by every stage (events,
 * guests, RSVPs, registry, goals, contributions, media):
 *
 * - a user may manage a celebration when they own it, or when its owner is the other member of the
 *   user's ACTIVE couple (a pending couple or an ended one grants nothing);
 * - anyone else gets 404, never 403, so ids leak nothing;
 * - only the owner may delete (requireOwner).
 *
 * Pairing therefore grants access with no extra step, and unlinking takes it away while the owner
 * keeps the celebration. The couple itself is optional: an unpaired user manages their own.
 */
export class CelebrationAccess {
  constructor(private readonly db: Collections) {}

  async scope(userId: string): Promise<ManagerScope> {
    const me = new ObjectId(userId);
    const user = await this.db.users.findOne(
      { _id: me, deletedAt: null },
      { projection: { activeCoupleId: 1 } },
    );
    if (!user) throw errors.unauthorized('Account no longer exists');
    let partnerId: ObjectId | null = null;
    if (user.activeCoupleId) {
      const couple = await this.db.couples.findOne(
        { _id: user.activeCoupleId, status: 'active', memberIds: me },
        { projection: { memberIds: 1 } },
      );
      partnerId = couple?.memberIds.find((m) => !m.equals(me)) ?? null;
    }
    return { me, partnerId, ownerIds: partnerId ? [me, partnerId] : [me] };
  }

  roleOf(scope: ManagerScope, celebration: Pick<CelebrationDoc, 'ownerUserId'>): CelebrationRole | null {
    if (celebration.ownerUserId.equals(scope.me)) return 'owner';
    if (scope.partnerId && celebration.ownerUserId.equals(scope.partnerId)) return 'partner';
    return null;
  }

  /** The celebration and the caller's role in it; 404 when it does not exist or the caller may not manage it. */
  async require(userId: string, celebrationId: ObjectId): Promise<ManagedCelebration> {
    const scope = await this.scope(userId);
    const celebration = await this.db.celebrations.findOne({
      _id: celebrationId,
      ownerUserId: { $in: scope.ownerIds },
    });
    const role = celebration ? this.roleOf(scope, celebration) : null;
    if (!celebration || !role) throw errors.notFound('Celebration');
    return { celebration, role, scope };
  }

  /** As require, then 403 for the partner: only the owner may do this (delete the celebration). */
  async requireOwner(userId: string, celebrationId: ObjectId): Promise<ManagedCelebration> {
    const managed = await this.require(userId, celebrationId);
    if (managed.role !== 'owner') throw errors.forbidden('Only the owner can delete this celebration');
    return managed;
  }
}
