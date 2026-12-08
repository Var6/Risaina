import type { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import { COLLECTION_NAMES } from '../../db/collections.js';
import type { CelebrationDoc, CelebrationEventDoc } from '../../db/types.js';
import { isoOrNull } from '../../lib/time.js';
import { CelebrationAccess } from './access.js';
import { type CelebrationOverviewDto, OVERVIEW_RECENT_LIMIT } from './overview-schemas.js';
import { CelebrationRepo } from './repo.js';
import { hasUpiDestination } from './service.js';

type Recent = CelebrationOverviewDto['recent'][number];

/** One recent row before names are filled in. */
interface RawRecent {
  type: 'rsvp' | 'reservation' | 'pledge';
  at: Date;
  id: ObjectId;
  guestId: ObjectId | null;
  itemId?: ObjectId;
  goalId?: ObjectId | null;
  describe: (names: Lookups) => string;
}

interface Lookups {
  events: Map<string, string>;
  items: Map<string, string>;
  goals: Map<string, string>;
}

interface GuestTotals {
  total: number;
  people: number;
  withLink: number;
  opened: number;
  invitations: number;
  answered: number;
}

/**
 * GET /celebrations/:id/overview (stage 9): the couple's dashboard totals in one answer, owner or
 * partner only. Built to stay fast at 2,000 guests: one aggregate per collection (guests, RSVPs,
 * registry items, pledges), all in parallel after the celebration's events (at most 30) are read,
 * plus index-backed "newest 10" reads for the recent activity and one small name lookup.
 */
export class OverviewService {
  private readonly access: CelebrationAccess;
  private readonly celebrations: CelebrationRepo;

  constructor(private readonly ctx: AppContext) {
    this.access = new CelebrationAccess(ctx.db);
    this.celebrations = new CelebrationRepo(ctx.db);
  }

  async overview(userId: string, id: ObjectId): Promise<CelebrationOverviewDto> {
    const { celebration } = await this.access.require(userId, id);
    const cid = celebration._id;
    const now = this.ctx.now();

    const eventsP = this.celebrations.listEvents(cid);
    const [{ guests, rsvp }, registry, money, recentRaw, events] = await Promise.all([
      eventsP.then(async (events) => {
        const eventIds = events.map((e) => e._id);
        const [guests, rsvp] = await Promise.all([
          this.guestTotals(cid, eventIds),
          this.rsvpTotals(cid, eventIds),
        ]);
        return { guests, rsvp };
      }),
      this.registryTotals(cid),
      this.moneyTotals(cid),
      this.recentRows(cid),
      eventsP,
    ]);

    return {
      site: {
        status: celebration.status,
        publishedAt: isoOrNull(celebration.publishedAt),
        slug: celebration.slug,
        eventsCount: events.length,
        nextEvent: nextEventOf(events, now),
      },
      guests: {
        total: guests.total,
        people: guests.people,
        withLink: guests.withLink,
        opened: guests.opened,
      },
      rsvp: { ...rsvp, noReply: Math.max(0, guests.invitations - guests.answered) },
      registry: sectionOrNull(celebration.gifts?.physical === true, registry.items > 0, {
        enabled: celebration.gifts?.physical === true,
        ...registry,
      }),
      money: sectionOrNull(celebration.gifts?.money === true, money.count > 0, {
        enabled: celebration.gifts?.money === true,
        upiReady: hasUpiDestination(celebration.upi),
        confirmedPaise: money.confirmedPaise,
        pendingCount: money.pendingCount,
        pendingPaise: money.pendingPaise,
      }),
      recent: await this.describeRecent(celebration, recentRaw, events),
    };
  }

  // --- aggregates (one per collection) -----------------------------------------------------------

  /**
   * Guest counts, plus what noReply needs: per guest, the current events it is invited to ([] = all)
   * and how many of those it answered (a $lookup on rsvps.guestId, indexed). noReply is then exactly
   * GET …/rsvps/stats's noReply summed over the events.
   */
  private async guestTotals(celebrationId: ObjectId, eventIds: ObjectId[]): Promise<GuestTotals> {
    const eventIdsOf = { $ifNull: ['$eventIds', []] };
    const [row] = await this.ctx.db.guests
      .aggregate<GuestTotals>([
        { $match: { celebrationId } },
        {
          $project: {
            partySizeMax: 1,
            hasLink: { $eq: [{ $type: '$inviteTokenHash' }, 'string'] },
            opened: { $ne: [{ $ifNull: ['$openedAt', null] }, null] },
            invited: {
              $cond: [
                { $eq: [{ $size: eventIdsOf }, 0] },
                { $literal: eventIds },
                { $setIntersection: [eventIdsOf, { $literal: eventIds }] },
              ],
            },
          },
        },
        {
          $lookup: {
            from: COLLECTION_NAMES.rsvps,
            localField: '_id',
            foreignField: 'guestId',
            pipeline: [{ $project: { _id: 0, eventId: 1 } }],
            as: 'answers',
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            people: { $sum: '$partySizeMax' },
            withLink: { $sum: { $cond: ['$hasLink', 1, 0] } },
            opened: { $sum: { $cond: ['$opened', 1, 0] } },
            invitations: { $sum: { $size: '$invited' } },
            answered: { $sum: { $size: { $setIntersection: ['$invited', '$answers.eventId'] } } },
          },
        },
        { $project: { _id: 0 } },
      ])
      .toArray();
    return row ?? { total: 0, people: 0, withLink: 0, opened: 0, invitations: 0, answered: 0 };
  }

  private async rsvpTotals(
    celebrationId: ObjectId,
    eventIds: ObjectId[],
  ): Promise<Omit<CelebrationOverviewDto['rsvp'], 'noReply'>> {
    const rows = await this.ctx.db.rsvps
      .aggregate<{ _id: string; count: number; people: number }>([
        { $match: { celebrationId, eventId: { $in: eventIds } } },
        { $group: { _id: '$status', count: { $sum: 1 }, people: { $sum: '$partySize' } } },
      ])
      .toArray();
    const of = (status: string) => rows.find((r) => r._id === status);
    return {
      responded: rows.reduce((s, r) => s + r.count, 0),
      attendingPeople: of('attending')?.people ?? 0,
      declined: of('declined')?.count ?? 0,
      maybe: of('maybe')?.count ?? 0,
    };
  }

  /** Every gift, hidden ones included (as GET …/registry/summary). */
  private async registryTotals(celebrationId: ObjectId): Promise<{
    items: number;
    totalRequired: number;
    totalReserved: number;
    totalDelivered: number;
  }> {
    const [row] = await this.ctx.db.registryItems
      .aggregate<{ items: number; totalRequired: number; totalReserved: number; totalDelivered: number }>([
        { $match: { celebrationId } },
        {
          $group: {
            _id: null,
            items: { $sum: 1 },
            totalRequired: { $sum: '$quantityRequired' },
            totalReserved: { $sum: '$quantityReserved' },
            totalDelivered: { $sum: '$quantityDelivered' },
          },
        },
        { $project: { _id: 0 } },
      ])
      .toArray();
    return row ?? { items: 0, totalRequired: 0, totalReserved: 0, totalDelivered: 0 };
  }

  private async moneyTotals(celebrationId: ObjectId): Promise<{
    count: number;
    confirmedPaise: number;
    pendingCount: number;
    pendingPaise: number;
  }> {
    const rows = await this.ctx.db.contributions
      .aggregate<{ _id: string; count: number; paise: number }>([
        { $match: { celebrationId } },
        { $group: { _id: '$status', count: { $sum: 1 }, paise: { $sum: '$amountPaise' } } },
      ])
      .toArray();
    const of = (status: string) => rows.find((r) => r._id === status);
    return {
      count: rows.reduce((s, r) => s + r.count, 0),
      confirmedPaise: of('received')?.paise ?? 0,
      pendingCount: of('pending')?.count ?? 0,
      pendingPaise: of('pending')?.paise ?? 0,
    };
  }

  // --- recent activity ---------------------------------------------------------------------------

  /** The newest 10 of each kind (index-backed), merged and cut to the newest 10 overall. */
  private async recentRows(celebrationId: ObjectId): Promise<RawRecent[]> {
    const limit = OVERVIEW_RECENT_LIMIT;
    const [rsvps, reservations, pledges] = await Promise.all([
      this.ctx.db.rsvps
        .find(
          { celebrationId },
          { projection: { guestId: 1, eventId: 1, status: 1, partySize: 1, updatedAt: 1 } },
        )
        .sort({ updatedAt: -1, _id: -1 })
        .limit(limit)
        .toArray(),
      this.ctx.db.reservations
        .find(
          { celebrationId },
          { projection: { guestId: 1, itemId: 1, quantity: 1, status: 1, createdAt: 1 } },
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit)
        .toArray(),
      this.ctx.db.contributions
        .find(
          { celebrationId },
          { projection: { guestId: 1, goalId: 1, amountPaise: 1, status: 1, createdAt: 1 } },
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit)
        .toArray(),
    ]);
    const rows: RawRecent[] = [
      ...rsvps.map(
        (r): RawRecent => ({
          type: 'rsvp',
          at: r.updatedAt,
          id: r._id,
          guestId: r.guestId,
          describe: (n) =>
            rsvpSummary(n.events.get(r.eventId.toHexString()) ?? 'An event', r.status, r.partySize),
        }),
      ),
      ...reservations.map(
        (r): RawRecent => ({
          type: 'reservation',
          at: r.createdAt,
          id: r._id,
          guestId: r.guestId,
          itemId: r.itemId,
          describe: (n) =>
            reservationSummary(n.items.get(r.itemId.toHexString()) ?? 'a gift', r.quantity, r.status),
        }),
      ),
      ...pledges.map(
        (p): RawRecent => ({
          type: 'pledge',
          at: p.createdAt,
          id: p._id,
          guestId: p.guestId ?? null,
          goalId: p.goalId ?? null,
          describe: (n) =>
            pledgeSummary(
              p.amountPaise,
              p.goalId ? (n.goals.get(p.goalId.toHexString()) ?? 'a goal') : 'General gift',
              p.status,
            ),
        }),
      ),
    ];
    rows.sort(
      (a, b) => b.at.getTime() - a.at.getTime() || b.id.toHexString().localeCompare(a.id.toHexString()),
    );
    return rows.slice(0, limit);
  }

  private async describeRecent(
    celebration: CelebrationDoc,
    rows: RawRecent[],
    events: CelebrationEventDoc[],
  ): Promise<Recent[]> {
    if (rows.length === 0) return [];
    const cid = celebration._id;
    const ids = (pick: (r: RawRecent) => ObjectId | null | undefined) => uniqueIds(rows.map(pick));
    const guestIds = ids((r) => r.guestId);
    const itemIds = ids((r) => r.itemId);
    const goalIds = ids((r) => r.goalId);
    const [guests, items, goals] = await Promise.all([
      guestIds.length
        ? this.ctx.db.guests
            .find({ _id: { $in: guestIds }, celebrationId: cid }, { projection: { name: 1 } })
            .toArray()
        : [],
      itemIds.length
        ? this.ctx.db.registryItems
            .find({ _id: { $in: itemIds }, celebrationId: cid }, { projection: { name: 1 } })
            .toArray()
        : [],
      goalIds.length
        ? this.ctx.db.giftGoals
            .find({ _id: { $in: goalIds }, celebrationId: cid }, { projection: { title: 1 } })
            .toArray()
        : [],
    ]);
    const names = new Map(guests.map((g) => [g._id.toHexString(), g.name]));
    const lookups: Lookups = {
      events: new Map(events.map((e) => [e._id.toHexString(), e.title])),
      items: new Map(items.map((i) => [i._id.toHexString(), i.name])),
      goals: new Map(goals.map((g) => [g._id.toHexString(), g.title])),
    };
    return rows.map((r) => ({
      type: r.type,
      at: r.at.toISOString(),
      guestName: r.guestId ? (names.get(r.guestId.toHexString()) ?? null) : null,
      summary: r.describe(lookups),
    }));
  }
}

// --- pure helpers ------------------------------------------------------------------------------------

/** A section the couple turned off and never used is null; otherwise it is shown with its switch. */
function sectionOrNull<T>(enabled: boolean, hasData: boolean, value: T): T | null {
  return enabled || hasData ? value : null;
}

/** The earliest event that has not ended yet (endsAt, else startsAt, is now or later). */
export function nextEventOf(
  events: Pick<CelebrationEventDoc, 'title' | 'startsAt' | 'endsAt'>[],
  now: Date,
): { title: string; startsAt: string } | null {
  let next: Pick<CelebrationEventDoc, 'title' | 'startsAt' | 'endsAt'> | null = null;
  for (const e of events) {
    const end = e.endsAt ?? e.startsAt;
    if (end.getTime() < now.getTime()) continue;
    if (!next || e.startsAt.getTime() < next.startsAt.getTime()) next = e;
  }
  return next ? { title: next.title, startsAt: next.startsAt.toISOString() } : null;
}

export function rsvpSummary(eventTitle: string, status: string, partySize: number): string {
  if (status === 'attending') return `${eventTitle}: attending (${people(partySize)})`;
  if (status === 'declined') return `${eventTitle}: not coming`;
  if (status === 'maybe') return `${eventTitle}: maybe`;
  return `${eventTitle}: ${status}`;
}

export function reservationSummary(itemName: string, quantity: number, status: string): string {
  const base = `Reserved ${quantity} × ${itemName}`;
  if (status === 'cancelled') return `${base} (cancelled)`;
  if (status === 'delivered') return `${base} (delivered)`;
  return base;
}

const PLEDGE_STATUS: Record<string, string> = {
  pending: 'waiting for you to confirm',
  received: 'received',
  rejected: 'not received',
  withdrawn: 'withdrawn by the guest',
};

export function pledgeSummary(amountPaise: number, goalTitle: string, status: string): string {
  return `${formatRupees(amountPaise)} to ${goalTitle} (${PLEDGE_STATUS[status] ?? status})`;
}

/** "₹1,100" or "₹1,100.50", Indian digit grouping ("₹1,00,000"). */
export function formatRupees(paise: number): string {
  const whole = paise % 100 === 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(paise / 100);
}

function people(n: number): string {
  return `${n} ${n === 1 ? 'person' : 'people'}`;
}

function uniqueIds(ids: (ObjectId | null | undefined)[]): ObjectId[] {
  const seen = new Map<string, ObjectId>();
  for (const id of ids) if (id) seen.set(id.toHexString(), id);
  return [...seen.values()];
}
