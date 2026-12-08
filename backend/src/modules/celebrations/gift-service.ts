import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import { type TxSession, withTransaction } from '../../db/transactions.js';
import type { CelebrationDoc, ContributionDoc, ContributionStatus, GiftGoalDoc } from '../../db/types.js';
import { randomToken, sha256Hex } from '../../lib/crypto.js';
import { AppError, errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { isDuplicateKey } from '../auth/service.js';
import { CelebrationAccess } from './access.js';
import { toCsv } from './csv.js';
import { toGiftGoalDto, toPledgeDto, toPublicGiftGoalDto, toPublicPledgeDto } from './dto.js';
import { GiftPushNotifier } from './gift-push.js';
import { encodePledgeCursor, GiftRepo, type PledgeTotalsRow } from './gift-repo.js';
import {
  type CreateGoalInput,
  type GiftGoalDto,
  type GiftSummaryDto,
  MAX_GIFT_GOALS,
  MAX_PLEDGE_MANAGE_TOKENS_PER_QUERY,
  MAX_PLEDGES_PER_CELEBRATION,
  type PatchGoalInput,
  PLEDGE_MANAGE_TOKEN_BYTES,
  PLEDGE_MANAGE_TOKEN_PATTERN,
  type PledgeDto,
  type PledgeInput,
  type PublicGiftGoalDto,
  type PublicPledgeDto,
} from './gift-schemas.js';
import { GuestRepo } from './guest-repo.js';
import { siteLinksOf } from './media-service.js';
import { deleteMediaObjects, discardMedia, markDeleted } from './media-store.js';
import {
  blankToNull,
  findPersonalGuest,
  findResponseTokenGuest,
  honeypotFilled,
  identifyPublicGuest,
} from './public-guest.js';
import { publicPictureUrls } from './public-media.js';
import { CelebrationRepo } from './repo.js';
import { RESPONSE_TOKEN_BYTES } from './rsvp-schemas.js';
import { dateTimeFormatter } from './rsvp-service.js';
import { hasUpiDestination } from './service.js';
import { isValidSlug } from './slugs.js';
import { UpiQrService } from './upi-qr-service.js';

const MAX_PATCH_ATTEMPTS = 5;

export interface PledgeResult {
  /** false for a repeat of an earlier idempotencyKey (200 instead of 201). */
  created: boolean;
  body: { pledge: PublicPledgeDto; manageToken: string | null; responseToken: string | null };
}

interface PledgeListItem {
  pledge: PledgeDto;
  goal: { id: string; title: string } | null;
  guest: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    household: string | null;
  } | null;
}

/**
 * Money gifts by UPI (stages 7–8). Risaina never processes, holds or moves money: a guest pays the
 * couple's own UPI directly and records a PLEDGE here.
 *
 * Status rules:
 * - every pledge is created 'pending' (the public body has no status);
 * - ONLY the couple's PATCH (setPledgeStatus) moves a pledge between pending, received and rejected.
 *   No other code path sets 'received';
 * - the guest may withdraw (manage token) only while pending; 'withdrawn' is final.
 *
 * A goal's confirmedPaise is the sum of its RECEIVED pledges: it moves (+amount into received,
 * −amount out of it) only inside the transaction that changes the pledge's status, guarded by a
 * compare-and-set on the pledge's status and version, so racing PATCHes never count twice.
 *
 * Privacy (decision D6): public answers carry goal progress only (as the couple's progressDisplay
 * allows, received pledges only), never pledge counts, names, amounts, messages, references or
 * pending sums. A guest sees only their own pledges. Names and amounts are on owner routes only.
 */
export class GiftService {
  private readonly repo: GiftRepo;
  private readonly guests: GuestRepo;
  private readonly celebrations: CelebrationRepo;
  private readonly access: CelebrationAccess;
  private readonly qr: UpiQrService;
  private readonly pushes: GiftPushNotifier;

  constructor(private readonly ctx: AppContext) {
    this.repo = new GiftRepo(ctx.db);
    this.guests = new GuestRepo(ctx.db);
    this.celebrations = new CelebrationRepo(ctx.db);
    this.access = new CelebrationAccess(ctx.db);
    this.qr = new UpiQrService(ctx);
    this.pushes = new GiftPushNotifier(ctx);
  }

  private transaction<T>(work: (session: TxSession) => Promise<T>): Promise<T> {
    return withTransaction(this.ctx.mongoDb.client, work);
  }

  // --- public --------------------------------------------------------------------------------------

  /** GET /public/c/:slug/gifts: where to pay, and goal progress only. */
  async publicGifts(slug: string): Promise<{
    upi: { upiId: string | null; payeeName: string | null; qrUrl: string | null };
    goals: PublicGiftGoalDto[];
  }> {
    const celebration = await this.site(slug);
    const [goals, qr] = await Promise.all([
      this.repo.listPublicGoals(celebration._id),
      this.qr.publicQrUrl(celebration),
    ]);
    // Stage 10: an uploaded picture as a signed URL; an external one left out when its link is bad.
    const pictures = await publicPictureUrls(this.ctx, celebration._id, 'goal', goals);
    return {
      upi: {
        upiId: celebration.upi?.upiId ?? null,
        payeeName: celebration.upi?.payeeName ?? null,
        qrUrl: qr,
      },
      goals: goals.map((g) => ({
        ...toPublicGiftGoalDto(g),
        imageUrl: pictures.get(g._id.toHexString()) ?? null,
      })),
    };
  }

  /**
   * POST /public/gifts/pledge. A repeat of an idempotencyKey returns the first pledge (created:
   * false). Otherwise, in one transaction: the new public guest (if any) is inserted, the goal (if
   * any) is touched while active, and the pledge is inserted with status 'pending'.
   */
  async pledge(input: PledgeInput): Promise<PledgeResult> {
    const now = this.ctx.now();
    if (honeypotFilled(input.website)) return fakePledge(input, now);
    const celebration = await this.site(input.slug);

    const repeat = await this.repo.findByIdempotencyKey(celebration._id, input.idempotencyKey);
    if (repeat) return this.repeatOf(repeat);

    const goalId = input.goalId ? new ObjectId(input.goalId) : null;
    if (goalId) {
      // Early, friendly answers; the transaction below checks again.
      const goal = await this.repo.findGoal(goalId, celebration._id);
      if (!goal || !isPublicGoal(goal)) throw errors.notFound('Gift goal');
      if (goal.status !== 'active') throw errors.goalClosed();
    }
    if ((await this.repo.countPledges(celebration._id)) >= MAX_PLEDGES_PER_CELEBRATION) {
      throw errors.limitReached('This site cannot take more gifts');
    }

    const identity = await identifyPublicGuest(this.guests, this.celebrations, celebration, input, now);
    const manageToken = randomToken(PLEDGE_MANAGE_TOKEN_BYTES);
    const pledge: ContributionDoc = {
      _id: newId(),
      celebrationId: celebration._id,
      goalId,
      guestId: identity.guest._id,
      amountPaise: input.amountPaise,
      message: blankToNull(input.message),
      guestReference: blankToNull(input.guestReference),
      method: 'upi_direct',
      status: 'pending', // always: only the couple's PATCH ever sets received or rejected
      decidedBy: null,
      decidedAt: null,
      idempotencyKey: input.idempotencyKey,
      manageTokenHash: sha256Hex(manageToken),
      via: identity.via,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    let goalTitle: string | null = null;
    try {
      goalTitle = await this.transaction(async (session) => {
        if (identity.isNew) await this.ctx.db.guests.insertOne(identity.guest, { session });
        let title: string | null = null;
        if (goalId) {
          const goal = await this.repo.touchActiveGoal(goalId, celebration._id, now, session);
          if (!goal) {
            const current = await this.repo.findGoal(goalId, celebration._id, session);
            if (!current || !isPublicGoal(current)) throw errors.notFound('Gift goal');
            throw errors.goalClosed();
          }
          title = goal.title;
        }
        await this.repo.insertPledge(pledge, session);
        return title;
      });
    } catch (err) {
      if (isDuplicateKey(err)) {
        // The same idempotencyKey committed first (a double tap or a retry racing the original).
        const first = await this.repo.findByIdempotencyKey(celebration._id, input.idempotencyKey);
        if (first) return this.repeatOf(first);
        throw errors.conflict('Could not save the gift; try again');
      }
      throw err;
    }
    // Stage 9: a content-free push to the couple's phones (coalesced to one per 10 minutes). In the
    // background, after the pledge is stored: a push failure never fails the pledge.
    this.ctx.background.run('wedding_gift_push', () => this.pushes.pledgeRecorded(celebration));
    return {
      created: true,
      body: {
        pledge: toPublicPledgeDto(pledge, goalTitle),
        manageToken,
        responseToken: identity.responseToken,
      },
    };
  }

  /**
   * GET /public/gifts/mine: the visitor's own pledges, every status (so "Received by the couple"
   * shows), by their manage tokens and/or every pledge of their personal-link or response-token guest.
   * Unknown, malformed or other sites' tokens add nothing.
   */
  async mine(query: {
    slug: string;
    manageTokens?: string | undefined;
    token?: string | undefined;
    responseToken?: string | undefined;
  }): Promise<{ pledges: PublicPledgeDto[] }> {
    const celebration = await this.site(query.slug);
    const hashes = (query.manageTokens ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter((t) => PLEDGE_MANAGE_TOKEN_PATTERN.test(t))
      .slice(0, MAX_PLEDGE_MANAGE_TOKENS_PER_QUERY)
      .map(sha256Hex);
    const guestIds: ObjectId[] = [];
    if (query.token) {
      const personal = await findPersonalGuest(this.guests, this.celebrations, query.token).catch(
        (err: unknown) => {
          if (err instanceof AppError && err.statusCode === 404) return null;
          throw err;
        },
      );
      if (personal?.celebration._id.equals(celebration._id)) guestIds.push(personal.guest._id);
    }
    const byResponse = await findResponseTokenGuest(this.guests, celebration._id, query.responseToken);
    if (byResponse) guestIds.push(byResponse._id);
    const rows = await this.repo.ofVisitor(celebration._id, hashes, guestIds);
    return { pledges: await this.publicDtos(rows) };
  }

  /** POST /public/gifts/withdraw: only while pending (409 pledge_not_pending otherwise). */
  async withdraw(manageToken: string): Promise<{ pledge: PublicPledgeDto }> {
    const found = PLEDGE_MANAGE_TOKEN_PATTERN.test(manageToken)
      ? await this.repo.findByManageTokenHash(sha256Hex(manageToken))
      : null;
    if (!found) throw errors.notFound('Gift');
    const celebration = await this.celebrations.findById(found.celebrationId);
    if (!isMoneyOpen(celebration)) throw errors.notFound('Gift');
    if (found.status !== 'pending') throw errors.pledgeNotPending(found.status);
    // A withdrawal never touches a counter (only received pledges count), so one atomic update is
    // enough: it matches only while the pledge is still pending at the version read.
    const updated = await this.repo.moveStatus(
      found,
      { status: 'withdrawn', updatedAt: this.ctx.now() },
      undefined,
    );
    if (!updated) {
      const current = await this.repo.findPledge(found._id, found.celebrationId);
      throw errors.pledgeNotPending(current?.status ?? 'gone');
    }
    const [dto] = await this.publicDtos([updated]);
    return { pledge: dto! };
  }

  // --- owner: goals --------------------------------------------------------------------------------

  async listGoals(userId: string, id: ObjectId): Promise<{ goals: GiftGoalDto[] }> {
    const { celebration } = await this.access.require(userId, id);
    return { goals: (await this.repo.listGoals(celebration._id)).map(toGiftGoalDto) };
  }

  async createGoal(userId: string, id: ObjectId, input: CreateGoalInput): Promise<{ goal: GiftGoalDto }> {
    const { celebration, scope } = await this.access.require(userId, id);
    if ((await this.repo.countGoals(celebration._id)) >= MAX_GIFT_GOALS) {
      throw errors.limitReached(`At most ${MAX_GIFT_GOALS} gift goals per celebration`);
    }
    const now = this.ctx.now();
    const doc: GiftGoalDoc = {
      _id: newId(),
      celebrationId: celebration._id,
      title: input.title,
      description: blankToNull(input.description),
      imageUrl: blankToNull(input.imageUrl),
      targetPaise: input.targetPaise ?? null,
      confirmedPaise: 0,
      status: input.status ?? 'active',
      progressDisplay: input.progressDisplay ?? 'amount',
      order: await this.repo.nextOrder(celebration._id),
      version: 1,
      updatedBy: scope.me,
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.insertGoal(doc);
    if (doc.imageUrl) siteLinksOf(this.ctx).syncSoon(celebration._id);
    return { goal: toGiftGoalDto(doc) };
  }

  async updateGoal(
    userId: string,
    id: ObjectId,
    goalId: ObjectId,
    patch: PatchGoalInput,
  ): Promise<{ goal: GiftGoalDto }> {
    const { celebration, scope } = await this.access.require(userId, id);
    for (let attempt = 0; attempt < MAX_PATCH_ATTEMPTS; attempt++) {
      const current = await this.repo.findGoal(goalId, celebration._id);
      if (!current) throw errors.notFound('Gift goal');
      if (patch.expectedVersion !== undefined && patch.expectedVersion !== current.version) {
        throw goalVersionConflict(current);
      }
      const set: Partial<GiftGoalDoc> = { updatedAt: this.ctx.now(), updatedBy: scope.me };
      if (patch.title !== undefined) set.title = patch.title;
      if (patch.description !== undefined) set.description = blankToNull(patch.description);
      if (patch.imageUrl !== undefined) set.imageUrl = blankToNull(patch.imageUrl);
      // Stage 10: a picture is an upload or a URL, never both; a new URL replaces the upload.
      if (set.imageUrl) set.imageMediaId = null;
      if (patch.targetPaise !== undefined) set.targetPaise = patch.targetPaise;
      if (patch.status !== undefined) set.status = patch.status;
      if (patch.progressDisplay !== undefined) set.progressDisplay = patch.progressDisplay;
      const updated = await this.repo.patchGoalAtVersion(goalId, celebration._id, current.version, set);
      if (updated) {
        if (set.imageUrl) {
          const uploads = await this.ctx.db.celebrationMedia
            .find({
              celebrationId: celebration._id,
              album: 'goal',
              ownerRef: goalId,
              status: { $ne: 'deleted' },
            })
            .toArray();
          await discardMedia(this.mediaStore(), uploads);
        }
        if (patch.imageUrl !== undefined) siteLinksOf(this.ctx).syncSoon(celebration._id);
        return { goal: toGiftGoalDto(updated) };
      }
    }
    throw errors.conflict('The goal is being changed at the same time; try again');
  }

  /**
   * Deletes a goal that has no pledges at all. With any pledge (whatever its status) it is 409
   * has_pledges: money history is never deleted silently; close or hide the goal instead. One
   * transaction, and a pledge in flight touches the goal, so the two can never both succeed.
   */
  async deleteGoal(userId: string, id: ObjectId, goalId: ObjectId): Promise<void> {
    const { celebration } = await this.access.require(userId, id);
    const pictures = await this.transaction(async (session) => {
      const goal = await this.repo.findGoal(goalId, celebration._id, session);
      if (!goal) throw errors.notFound('Gift goal');
      const pledges = await this.repo.countForGoal(goal._id, session);
      if (pledges > 0) throw errors.hasPledges(pledges);
      await this.repo.deleteGoal(goal._id, celebration._id, session);
      // Stage 10: its uploaded picture goes with it (the object after the commit).
      return markDeleted(
        this.ctx.db,
        { celebrationId: celebration._id, album: 'goal', ownerRef: goal._id },
        this.ctx.now(),
        session,
      );
    });
    await deleteMediaObjects(this.mediaStore(), pictures);
    siteLinksOf(this.ctx).syncSoon(celebration._id);
  }

  private mediaStore() {
    return { db: this.ctx.db, storage: this.ctx.storage, logger: this.ctx.logger, now: this.ctx.now };
  }

  async reorderGoals(userId: string, id: ObjectId, goalIds: string[]): Promise<{ goals: GiftGoalDto[] }> {
    const { celebration, scope } = await this.access.require(userId, id);
    const goals = await this.repo.listGoals(celebration._id);
    const known = new Set(goals.map((g) => g._id.toHexString()));
    const seen = new Set<string>();
    goalIds.forEach((gid, i) => {
      if (seen.has(gid)) {
        throw errors.validation('Each goal id must appear once', [
          { path: `/goalIds/${i}`, message: 'duplicate id' },
        ]);
      }
      seen.add(gid);
      if (!known.has(gid)) {
        throw errors.validation('Not a goal of this celebration', [
          { path: `/goalIds/${i}`, message: 'unknown goal id' },
        ]);
      }
    });
    if (seen.size !== known.size) {
      throw errors.validation('goalIds must list every goal of the celebration', [
        { path: '/goalIds', message: `expected ${known.size} ids, got ${seen.size}` },
      ]);
    }
    await this.repo.setOrder(
      celebration._id,
      goalIds.map((gid, order) => ({ id: new ObjectId(gid), order })),
      this.ctx.now(),
      scope.me,
    );
    return { goals: (await this.repo.listGoals(celebration._id)).map(toGiftGoalDto) };
  }

  // --- owner: pledges ------------------------------------------------------------------------------

  async listPledges(
    userId: string,
    id: ObjectId,
    query: {
      status?: ContributionStatus | undefined;
      goalId?: string | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<{ items: PledgeListItem[]; nextCursor: string | null }> {
    const { celebration } = await this.access.require(userId, id);
    const goalFilter =
      query.goalId === undefined ? undefined : query.goalId === 'general' ? null : new ObjectId(query.goalId);
    const rows = await this.repo.page(celebration._id, query.limit, {
      goalId: goalFilter,
      status: query.status,
      cursor: query.cursor,
    });
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const goals = new Map(
      (await this.repo.findGoals(uniqueIds(page.map((p) => p.goalId)))).map((g) => [g._id.toHexString(), g]),
    );
    const guests = new Map(
      (await this.guests.findMany(uniqueIds(page.map((p) => p.guestId)), celebration._id)).map((g) => [
        g._id.toHexString(),
        g,
      ]),
    );
    const items: PledgeListItem[] = page.map((p) => {
      const goal = p.goalId ? goals.get(p.goalId.toHexString()) : undefined;
      const g = p.guestId ? guests.get(p.guestId.toHexString()) : undefined;
      return {
        pledge: toPledgeDto(p),
        goal: p.goalId ? { id: p.goalId.toHexString(), title: goal?.title ?? '' } : null,
        guest: g
          ? {
              id: g._id.toHexString(),
              name: g.name,
              phone: g.phone ?? null,
              email: g.email ?? null,
              household: g.household ?? null,
            }
          : null,
      };
    });
    const last = page.at(-1);
    return { items, nextCursor: hasMore && last ? encodePledgeCursor(last) : null };
  }

  /**
   * PATCH …/gifts/pledges/:pledgeId: THE ONLY code path that sets 'received' (or 'rejected', or back
   * to 'pending'). In one transaction: read the pledge, compare-and-set its status at the version
   * read, and move the goal's confirmedPaise by +amount (into received) or −amount (out of it). A
   * racing PATCH fails the compare-and-set or conflicts and is retried on fresh state, where the
   * pledge already has its new status: the counter moves exactly once. The same status again is a
   * no-op (200, nothing moves). Withdrawn pledges are final (409 pledge_withdrawn).
   */
  async setPledgeStatus(
    userId: string,
    id: ObjectId,
    pledgeId: ObjectId,
    status: 'received' | 'rejected' | 'pending',
    expectedVersion: number | undefined,
  ): Promise<{ pledge: PledgeDto }> {
    const { celebration, scope } = await this.access.require(userId, id);
    for (let attempt = 0; attempt < MAX_PATCH_ATTEMPTS; attempt++) {
      const result = await this.transaction(async (session) => {
        const p = await this.repo.findPledge(pledgeId, celebration._id, session);
        if (!p) throw errors.notFound('Gift');
        if (expectedVersion !== undefined && expectedVersion !== p.version) {
          throw errors.versionConflict(`The gift changed (now at version ${p.version})`, {
            pledge: toPledgeDto(p),
          });
        }
        if (p.status === 'withdrawn') throw errors.pledgeWithdrawn();
        if (p.status === status) return p;
        const now = this.ctx.now();
        const updated = await this.repo.moveStatus(
          p,
          { status, decidedBy: scope.me, decidedAt: now, updatedAt: now },
          session,
        );
        if (!updated) return null; // changed meanwhile: read again
        const delta =
          (status === 'received' ? p.amountPaise : 0) - (p.status === 'received' ? p.amountPaise : 0);
        if (delta !== 0 && p.goalId) await this.repo.addConfirmed(p.goalId, delta, session);
        return updated;
      });
      if (result) return { pledge: toPledgeDto(result) };
    }
    throw errors.conflict('The gift is being changed at the same time; try again');
  }

  /** Totals for the couple (owner or partner): never on a public route. */
  async summary(userId: string, id: ObjectId): Promise<GiftSummaryDto> {
    const { celebration } = await this.access.require(userId, id);
    const [goals, totals] = await Promise.all([
      this.repo.listGoals(celebration._id),
      this.repo.totals(celebration._id),
    ]);
    const countsFor = (goalId: ObjectId | null) => countsOf(totals.filter((r) => sameId(r.goalId, goalId)));
    const perGoal: GiftSummaryDto['perGoal'] = goals.map((g) => ({
      goalId: g._id.toHexString(),
      title: g.title,
      status: g.status,
      targetPaise: g.targetPaise ?? null,
      ...countsFor(g._id),
      // what guests see: the goal's own counter (the same sum, kept by the status transactions)
      confirmedPaise: g.confirmedPaise,
    }));
    perGoal.push({ goalId: null, title: null, status: null, targetPaise: null, ...countsFor(null) });
    const all = countsOf(totals);
    return { ...all, perGoal };
  }

  /** GET …/gifts/pledges/export.csv: every pledge, oldest first, with the stage 5 CSV rules. */
  async exportCsv(userId: string, id: ObjectId): Promise<{ filename: string; csv: string }> {
    const { celebration } = await this.access.require(userId, id);
    const [pledges, goals, guestMap] = await Promise.all([
      this.repo.allOf(celebration._id),
      this.repo.listGoals(celebration._id),
      this.guests.byCelebration([celebration._id]),
    ]);
    const goalTitles = new Map(goals.map((g) => [g._id.toHexString(), g.title]));
    const guests = new Map(
      (guestMap.get(celebration._id.toHexString()) ?? []).map((g) => [g._id.toHexString(), g]),
    );
    const deciders = new Map(
      (
        await this.ctx.db.users
          .find(
            { _id: { $in: uniqueIds(pledges.map((p) => p.decidedBy)) } },
            { projection: { displayName: 1 } },
          )
          .toArray()
      ).map((u) => [u._id.toHexString(), u.displayName]),
    );
    const when = dateTimeFormatter(celebration.timeZone);
    const header = [
      'Pledged at',
      'Goal',
      'Amount (₹)',
      'Status',
      'Guest',
      'Household',
      'Phone',
      'Email',
      'UPI reference',
      'Message',
      'Via',
      'Decided by',
      'Decided at',
    ];
    const rows = pledges.map((p) => {
      const g = p.guestId ? guests.get(p.guestId.toHexString()) : undefined;
      return [
        when(p.createdAt),
        p.goalId ? (goalTitles.get(p.goalId.toHexString()) ?? '') : 'General gift',
        rupees(p.amountPaise),
        STATUS_LABELS[p.status] ?? p.status,
        g?.name ?? (p.guestId ? null : 'Removed guest'),
        g?.household ?? null,
        g?.phone ?? null,
        g?.email ?? null,
        p.guestReference ?? null,
        p.message ?? null,
        VIA_LABELS[p.via] ?? p.via,
        p.decidedBy ? (deciders.get(p.decidedBy.toHexString()) ?? null) : null,
        p.decidedAt ? when(p.decidedAt) : null,
      ];
    });
    return { filename: `${celebration.slug}-money-gifts.csv`, csv: toCsv(header, rows) };
  }

  // --- helpers -------------------------------------------------------------------------------------

  /** A published site with money gifts on and somewhere to pay; 404 otherwise. */
  private async site(slug: string): Promise<CelebrationDoc> {
    const celebration = isValidSlug(slug) ? await this.celebrations.findBySlug(slug) : null;
    if (!isMoneyOpen(celebration)) throw errors.notFound('Gifts');
    return celebration;
  }

  private async repeatOf(p: ContributionDoc): Promise<PledgeResult> {
    const [dto] = await this.publicDtos([p]);
    return { created: false, body: { pledge: dto!, manageToken: null, responseToken: null } };
  }

  private async publicDtos(rows: ContributionDoc[]): Promise<PublicPledgeDto[]> {
    const titles = new Map(
      (await this.repo.findGoals(uniqueIds(rows.map((r) => r.goalId)))).map((g) => [
        g._id.toHexString(),
        g.title,
      ]),
    );
    return rows.map((r) =>
      toPublicPledgeDto(r, r.goalId ? (titles.get(r.goalId.toHexString()) ?? '') : null),
    );
  }
}

/**
 * When a guest is deleted (stage 3 route), their pledges stay for the couple's money history with
 * guestId null (the name goes; amount, message and reference stay), inside the guest delete's
 * transaction. Counters do not move: a pledge's status does not change.
 */
export async function detachGuestPledges(
  ctx: AppContext,
  guestId: ObjectId,
  celebrationId: ObjectId,
  session: TxSession,
): Promise<void> {
  await new GiftRepo(ctx.db).detachGuest(guestId, celebrationId, ctx.now(), session);
}

// --- pure helpers ----------------------------------------------------------------------------------

/** Money gifts are open: published, gifts.money on, and the couple's UPI ID or QR set. */
export function isMoneyOpen(c: CelebrationDoc | null): c is CelebrationDoc {
  return c?.status === 'published' && c.gifts?.money === true && hasUpiDestination(c.upi);
}

/** Goals guests may see and pledge to (closed ones are shown but refuse pledges). */
function isPublicGoal(g: GiftGoalDoc): boolean {
  return g.status === 'active' || g.status === 'closed';
}

function countsOf(rows: PledgeTotalsRow[]): {
  confirmedPaise: number;
  pendingCount: number;
  pendingPaise: number;
  receivedCount: number;
  rejectedCount: number;
  withdrawnCount: number;
} {
  const pick = (status: string) => rows.filter((r) => r.status === status);
  const count = (status: string) => pick(status).reduce((s, r) => s + r.count, 0);
  const paise = (status: string) => pick(status).reduce((s, r) => s + r.paise, 0);
  return {
    confirmedPaise: paise('received'),
    pendingCount: count('pending'),
    pendingPaise: paise('pending'),
    receivedCount: count('received'),
    rejectedCount: count('rejected'),
    withdrawnCount: count('withdrawn'),
  };
}

function sameId(a: ObjectId | null, b: ObjectId | null): boolean {
  if (a === null || b === null) return a === b;
  return a.equals(b);
}

/** "1100.00": plain digits so spreadsheets can add the column up. */
function rupees(paise: number): string {
  return `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'Waiting for you to confirm',
  received: 'Received',
  rejected: 'Not received',
  withdrawn: 'Withdrawn by the guest',
};
const VIA_LABELS: Record<string, string> = { personal: 'Personal link', public: 'Public page' };

/** What a honeypot hit gets back: a believable 201, with nothing looked up or stored. */
function fakePledge(input: PledgeInput, now: Date): PledgeResult {
  return {
    created: true,
    body: {
      pledge: {
        id: newId().toHexString(),
        goalId: input.goalId ?? null,
        goalTitle: input.goalId ? '' : null,
        amountPaise: input.amountPaise,
        status: 'pending',
        createdAt: now.toISOString(),
      },
      manageToken: randomToken(PLEDGE_MANAGE_TOKEN_BYTES),
      responseToken: input.token === undefined ? randomToken(RESPONSE_TOKEN_BYTES) : null,
    },
  };
}

function goalVersionConflict(current: GiftGoalDoc) {
  return errors.versionConflict(`The goal changed (now at version ${current.version})`, {
    goal: toGiftGoalDto(current),
  });
}

function uniqueIds(ids: (ObjectId | null)[]): ObjectId[] {
  const seen = new Set<string>();
  const out: ObjectId[] = [];
  for (const id of ids) {
    if (!id) continue;
    const k = id.toHexString();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(id);
  }
  return out;
}
