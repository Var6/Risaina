import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import { type TxSession, withTransaction } from '../../db/transactions.js';
import type {
  CelebrationDoc,
  GuestDoc,
  RegistryItemDoc,
  ReservationDoc,
  ReservationVia,
} from '../../db/types.js';
import { randomToken, sha256Hex } from '../../lib/crypto.js';
import { AppError, errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { isDuplicateKey } from '../auth/service.js';
import { CelebrationAccess } from './access.js';
import {
  remainingOf,
  toPublicRegistryItemDto,
  toPublicReservationDto,
  toRegistryItemDto,
  toReservationDto,
} from './dto.js';
import { indexGuests } from './guest-match.js';
import { GuestRepo } from './guest-repo.js';
import { MAX_GUESTS_PER_CELEBRATION } from './guest-schemas.js';
import {
  blankToNull,
  buildPublicGuest,
  findPersonalGuest,
  findResponseTokenGuest,
  honeypotFilled,
} from './public-guest.js';
import { encodeReservationCursor, RegistryRepo } from './registry-repo.js';
import {
  type CreateItemInput,
  MANAGE_TOKEN_BYTES,
  MANAGE_TOKEN_PATTERN,
  MAX_MANAGE_TOKENS_PER_QUERY,
  MAX_PER_GUEST_PER_ITEM,
  MAX_REGISTRY_ITEMS,
  type PatchItemInput,
  type PublicRegistryItemDto,
  type PublicReservationDto,
  type RegistryItemDto,
  type RegistrySummaryDto,
  type ReservationDto,
  type ReserveInput,
} from './registry-schemas.js';
import { CelebrationRepo } from './repo.js';
import { RESPONSE_TOKEN_BYTES } from './rsvp-schemas.js';
import { isValidSlug } from './slugs.js';

/** Without expectedVersion, a PATCH that loses a compare-and-set race is re-applied on fresh state. */
const MAX_PATCH_ATTEMPTS = 5;

export interface ReserveResult {
  /** false for a repeat of an earlier idempotencyKey (200 instead of 201). */
  created: boolean;
  body: {
    reservation: PublicReservationDto;
    manageToken: string | null;
    responseToken: string | null;
  };
}

interface ReservationListItem {
  reservation: ReservationDto;
  item: { id: string; name: string };
  guest: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    household: string | null;
  } | null;
}

/**
 * The physical gift registry (stage 6). The couple lists gifts; a guest reserves one, or a few of a
 * multi-quantity item, so two guests never buy the same thing.
 *
 * Every change to a counter happens in the same transaction as the reservation change that causes
 * it: reserve (+reserved), cancel (−reserved), delivered (+delivered), item delete and guest delete.
 * So `quantityReserved` is always the sum over active and delivered reservations, and
 * `quantityDelivered` the sum over delivered ones. "Fully reserved" is derived, never stored.
 *
 * Privacy (decision D6): the public list shows availability only; a guest sees only their own
 * reservations; names and contacts are on owner routes only.
 */
export class RegistryService {
  private readonly repo: RegistryRepo;
  private readonly guests: GuestRepo;
  private readonly celebrations: CelebrationRepo;
  private readonly access: CelebrationAccess;

  constructor(private readonly ctx: AppContext) {
    this.repo = new RegistryRepo(ctx.db);
    this.guests = new GuestRepo(ctx.db);
    this.celebrations = new CelebrationRepo(ctx.db);
    this.access = new CelebrationAccess(ctx.db);
  }

  private transaction<T>(work: (session: TxSession) => Promise<T>): Promise<T> {
    return withTransaction(this.ctx.mongoDb.client, work);
  }

  // --- public --------------------------------------------------------------------------------------

  /** GET /public/c/:slug/registry: visible items in order, availability only. */
  async publicList(slug: string): Promise<{ items: PublicRegistryItemDto[] }> {
    const celebration = await this.site(slug);
    const items = await this.repo.listVisibleItems(celebration._id);
    return { items: items.map(toPublicRegistryItemDto) };
  }

  /**
   * POST /public/registry/reserve. A repeat of an idempotencyKey returns the first reservation
   * (created: false) and holds nothing more. Otherwise, in one transaction: the new public guest (if
   * any) is inserted, the 5-per-guest rule is checked, the units are taken with a conditional
   * update (the lock), and the reservation is inserted. Two guests can never both get the last one:
   * the losing transaction conflicts on the item, is retried by the driver, and then finds too few.
   */
  async reserve(input: ReserveInput): Promise<ReserveResult> {
    const now = this.ctx.now();
    if (honeypotFilled(input.website)) return fakeReservation(input);
    const celebration = await this.site(input.slug);
    const itemId = new ObjectId(input.itemId);

    const repeat = await this.repo.findByIdempotencyKey(celebration._id, input.idempotencyKey);
    if (repeat) return this.repeatOf(repeat);

    const identity = await this.identify(celebration, input, now);
    const manageToken = randomToken(MANAGE_TOKEN_BYTES);
    const reservation: ReservationDoc = {
      _id: newId(),
      celebrationId: celebration._id,
      itemId,
      guestId: identity.guest._id,
      quantity: input.quantity,
      status: 'active',
      manageTokenHash: sha256Hex(manageToken),
      via: identity.via,
      note: blankToNull(input.note),
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
      updatedAt: now,
    };

    let itemName: string;
    try {
      itemName = await this.transaction(async (session) => {
        if (identity.isNew) {
          await this.ctx.db.guests.insertOne(identity.guest, { session });
        } else {
          const held = await this.repo.activeQuantity(itemId, identity.guest._id, session);
          if (held + input.quantity > MAX_PER_GUEST_PER_ITEM) throw perGuestLimit(held);
        }
        const item = await this.repo.takeUnits(itemId, celebration._id, input.quantity, session);
        if (!item) {
          const current = await this.repo.findItem(itemId, celebration._id, session);
          if (current?.status !== 'available') throw errors.notFound('Gift');
          throw errors.notEnoughLeft(remainingOf(current));
        }
        try {
          await this.repo.insertReservation(reservation, session);
        } catch (err) {
          // Without a transaction (a standalone development mongod) nothing rolls the units back.
          if (!session) await this.repo.releaseUnits(itemId, input.quantity, undefined);
          throw err;
        }
        return item.name;
      });
    } catch (err) {
      if (isDuplicateKey(err)) {
        // The same idempotencyKey committed first (a double tap or a retry racing the original).
        const first = await this.repo.findByIdempotencyKey(celebration._id, input.idempotencyKey);
        if (first) return this.repeatOf(first);
        throw errors.conflict('Could not save the reservation; try again');
      }
      throw err;
    }
    return {
      created: true,
      body: {
        reservation: toPublicReservationDto(reservation, itemName),
        manageToken,
        responseToken: identity.responseToken,
      },
    };
  }

  /**
   * GET /public/registry/mine: the visitor's own active reservations, by their manage tokens and/or
   * every reservation of their personal-link or response-token guest. Unknown, malformed or other
   * sites' tokens add nothing (no error), so a browser can send everything it has.
   */
  async mine(query: {
    slug: string;
    manageTokens?: string | undefined;
    token?: string | undefined;
    responseToken?: string | undefined;
  }): Promise<{ reservations: PublicReservationDto[] }> {
    const celebration = await this.site(query.slug);
    const hashes = (query.manageTokens ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter((t) => MANAGE_TOKEN_PATTERN.test(t))
      .slice(0, MAX_MANAGE_TOKENS_PER_QUERY)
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
    const rows = await this.repo.activeOfVisitor(celebration._id, hashes, guestIds);
    return { reservations: await this.publicDtos(rows) };
  }

  /** POST /public/registry/cancel: only while active; the units go back in the same transaction. */
  async cancelByGuest(manageToken: string): Promise<{ reservation: PublicReservationDto }> {
    const found = MANAGE_TOKEN_PATTERN.test(manageToken)
      ? await this.repo.findByManageTokenHash(sha256Hex(manageToken))
      : null;
    if (!found) throw errors.notFound('Reservation');
    const celebration = await this.celebrations.findById(found.celebrationId);
    if (!isRegistryOpen(celebration)) throw errors.notFound('Reservation');
    if (found.status !== 'active') throw errors.reservationNotActive(found.status);
    const updated = await this.transaction((session) =>
      this.leaveActive(found, { status: 'cancelled', cancelledBy: 'guest' }, session),
    );
    const [dto] = await this.publicDtos([updated]);
    return { reservation: dto! };
  }

  // --- owner: items --------------------------------------------------------------------------------

  async listItems(userId: string, id: ObjectId): Promise<{ items: RegistryItemDto[] }> {
    const { celebration } = await this.access.require(userId, id);
    return { items: (await this.repo.listItems(celebration._id)).map(toRegistryItemDto) };
  }

  async createItem(userId: string, id: ObjectId, input: CreateItemInput): Promise<{ item: RegistryItemDto }> {
    const { celebration, scope } = await this.access.require(userId, id);
    if ((await this.repo.countItems(celebration._id)) >= MAX_REGISTRY_ITEMS) {
      throw errors.limitReached(`At most ${MAX_REGISTRY_ITEMS} gifts per registry`);
    }
    const now = this.ctx.now();
    const doc: RegistryItemDoc = {
      _id: newId(),
      celebrationId: celebration._id,
      name: input.name,
      description: blankToNull(input.description),
      imageUrl: blankToNull(input.imageUrl),
      productUrl: blankToNull(input.productUrl),
      pricePaise: input.pricePaise ?? null,
      quantityRequired: input.quantityRequired ?? 1,
      quantityReserved: 0,
      quantityDelivered: 0,
      status: input.status ?? 'available',
      order: await this.repo.nextOrder(celebration._id),
      version: 1,
      updatedBy: scope.me,
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.insertItem(doc);
    return { item: toRegistryItemDto(doc) };
  }

  /**
   * Partial change. quantityRequired can never go below quantityReserved (409 below_reserved): the
   * compare-and-set also requires it, so a reservation landing in between is caught too.
   */
  async updateItem(
    userId: string,
    id: ObjectId,
    itemId: ObjectId,
    patch: PatchItemInput,
  ): Promise<{ item: RegistryItemDto }> {
    const { celebration, scope } = await this.access.require(userId, id);
    for (let attempt = 0; attempt < MAX_PATCH_ATTEMPTS; attempt++) {
      const current = await this.repo.findItem(itemId, celebration._id);
      if (!current) throw errors.notFound('Gift');
      if (patch.expectedVersion !== undefined && patch.expectedVersion !== current.version) {
        throw itemVersionConflict(current);
      }
      if (patch.quantityRequired !== undefined && patch.quantityRequired < current.quantityReserved) {
        throw errors.belowReserved(current.quantityReserved);
      }
      const set: Partial<RegistryItemDoc> = { updatedAt: this.ctx.now(), updatedBy: scope.me };
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.description !== undefined) set.description = blankToNull(patch.description);
      if (patch.imageUrl !== undefined) set.imageUrl = blankToNull(patch.imageUrl);
      if (patch.productUrl !== undefined) set.productUrl = blankToNull(patch.productUrl);
      if (patch.pricePaise !== undefined) set.pricePaise = patch.pricePaise;
      if (patch.quantityRequired !== undefined) set.quantityRequired = patch.quantityRequired;
      if (patch.status !== undefined) set.status = patch.status;
      const updated = await this.repo.patchItemAtVersion(
        itemId,
        celebration._id,
        current.version,
        set,
        patch.quantityRequired,
      );
      if (updated) return { item: toRegistryItemDto(updated) };
      // Changed meanwhile (an edit, a reservation, a delete): the checks above run again on fresh state.
    }
    throw errors.conflict('The gift is being changed at the same time; try again');
  }

  /**
   * Deletes an item and its reservations. With active reservations it is 409 has_reservations unless
   * `force`: then those are cancelled by the couple and go with the item. One transaction.
   */
  async deleteItem(userId: string, id: ObjectId, itemId: ObjectId, force: boolean): Promise<void> {
    const { celebration } = await this.access.require(userId, id);
    await this.transaction(async (session) => {
      const item = await this.repo.findItem(itemId, celebration._id, session);
      if (!item) throw errors.notFound('Gift');
      const active = await this.repo.activeForItem(item._id, session);
      if (active.length > 0 && !force) {
        throw errors.hasReservations(
          active.length,
          active.reduce((sum, r) => sum + r.quantity, 0),
        );
      }
      await this.repo.deleteForItem(item._id, celebration._id, session);
      await this.repo.deleteItem(item._id, celebration._id, session);
    });
  }

  /** `itemIds` must name every item exactly once (400 otherwise); each item's order becomes its index. */
  async reorder(userId: string, id: ObjectId, itemIds: string[]): Promise<{ items: RegistryItemDto[] }> {
    const { celebration, scope } = await this.access.require(userId, id);
    const items = await this.repo.listItems(celebration._id);
    const known = new Set(items.map((i) => i._id.toHexString()));
    const seen = new Set<string>();
    itemIds.forEach((iid, i) => {
      if (seen.has(iid)) {
        throw errors.validation('Each gift id must appear once', [
          { path: `/itemIds/${i}`, message: 'duplicate id' },
        ]);
      }
      seen.add(iid);
      if (!known.has(iid)) {
        throw errors.validation('Not a gift of this registry', [
          { path: `/itemIds/${i}`, message: 'unknown gift id' },
        ]);
      }
    });
    if (seen.size !== known.size) {
      throw errors.validation('itemIds must list every gift of the registry', [
        { path: '/itemIds', message: `expected ${known.size} ids, got ${seen.size}` },
      ]);
    }
    await this.repo.setOrder(
      celebration._id,
      itemIds.map((iid, order) => ({ id: new ObjectId(iid), order })),
      this.ctx.now(),
      scope.me,
    );
    return { items: (await this.repo.listItems(celebration._id)).map(toRegistryItemDto) };
  }

  async summary(userId: string, id: ObjectId): Promise<RegistrySummaryDto> {
    const { celebration } = await this.access.require(userId, id);
    const items = await this.repo.listItems(celebration._id);
    const out: RegistrySummaryDto = {
      items: items.length,
      totalRequired: 0,
      totalReserved: 0,
      totalDelivered: 0,
      fullyReserved: 0,
    };
    for (const i of items) {
      out.totalRequired += i.quantityRequired;
      out.totalReserved += i.quantityReserved;
      out.totalDelivered += i.quantityDelivered;
      if (remainingOf(i) === 0) out.fullyReserved++;
    }
    return out;
  }

  // --- owner: reservations -------------------------------------------------------------------------

  async listReservations(
    userId: string,
    id: ObjectId,
    query: {
      itemId?: string | undefined;
      status?: 'active' | 'cancelled' | 'delivered' | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<{ items: ReservationListItem[]; nextCursor: string | null }> {
    const { celebration } = await this.access.require(userId, id);
    const rows = await this.repo.page(celebration._id, query.limit, {
      itemId: query.itemId ? new ObjectId(query.itemId) : undefined,
      status: query.status,
      cursor: query.cursor,
    });
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const items = new Map(
      (await this.repo.findItems(uniqueIds(page.map((r) => r.itemId)))).map((i) => [i._id.toHexString(), i]),
    );
    const guests = new Map(
      (await this.guests.findMany(uniqueIds(page.map((r) => r.guestId)), celebration._id)).map((g) => [
        g._id.toHexString(),
        g,
      ]),
    );
    const out: ReservationListItem[] = page.map((r) => {
      const g = guests.get(r.guestId.toHexString());
      return {
        reservation: toReservationDto(r),
        item: { id: r.itemId.toHexString(), name: items.get(r.itemId.toHexString())?.name ?? '' },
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
    return { items: out, nextCursor: hasMore && last ? encodeReservationCursor(last) : null };
  }

  /** The couple marks an active reservation delivered (+delivered) or cancels it (units freed). */
  async setReservationStatus(
    userId: string,
    id: ObjectId,
    reservationId: ObjectId,
    status: 'delivered' | 'cancelled',
  ): Promise<{ reservation: ReservationDto }> {
    const { celebration } = await this.access.require(userId, id);
    const updated = await this.transaction(async (session) => {
      const r = await this.repo.findReservation(reservationId, celebration._id, session);
      if (!r) throw errors.notFound('Reservation');
      if (r.status !== 'active') throw errors.reservationNotActive(r.status);
      return this.leaveActive(
        r,
        status === 'delivered' ? { status: 'delivered' } : { status: 'cancelled', cancelledBy: 'couple' },
        session,
      );
    });
    return { reservation: toReservationDto(updated) };
  }

  // --- helpers -------------------------------------------------------------------------------------

  /**
   * Moves an active reservation to cancelled or delivered and adjusts its item's counters, inside the
   * caller's transaction. 409 reservation_not_active when it is no longer active.
   */
  private async leaveActive(
    r: ReservationDoc,
    set: Pick<ReservationDoc, 'status'> & Partial<Pick<ReservationDoc, 'cancelledBy'>>,
    session: TxSession,
  ): Promise<ReservationDoc> {
    const updated = await this.repo.leaveActive(
      { _id: r._id, celebrationId: r.celebrationId },
      { ...set, updatedAt: this.ctx.now() },
      session,
    );
    if (!updated) {
      const current = await this.repo.findReservation(r._id, r.celebrationId, session);
      if (!current) throw errors.notFound('Reservation');
      throw errors.reservationNotActive(current.status);
    }
    if (set.status === 'cancelled') await this.repo.releaseUnits(r.itemId, r.quantity, session);
    else if (set.status === 'delivered') await this.repo.addDelivered(r.itemId, r.quantity, session);
    return updated;
  }

  /** A published site with the physical registry on; 404 otherwise (unknown, draft, archived, off). */
  private async site(slug: string): Promise<CelebrationDoc> {
    const celebration = isValidSlug(slug) ? await this.celebrations.findBySlug(slug) : null;
    if (!isRegistryOpen(celebration)) throw errors.notFound('Registry');
    return celebration;
  }

  /**
   * Who is reserving: the personal link's guest (it must be a guest of this site), the response
   * token's guest, or a new public guest (name and phone or email required; flagged when it looks like
   * an existing guest; not inserted yet, so a failed reservation leaves no guest behind).
   */
  private async identify(
    celebration: CelebrationDoc,
    input: ReserveInput,
    now: Date,
  ): Promise<{ guest: GuestDoc; isNew: boolean; via: ReservationVia; responseToken: string | null }> {
    if (input.token !== undefined) {
      const personal = await findPersonalGuest(this.guests, this.celebrations, input.token);
      if (!personal.celebration._id.equals(celebration._id)) throw errors.notFound('Invitation');
      return { guest: personal.guest, isNew: false, via: 'personal', responseToken: null };
    }
    const known = await findResponseTokenGuest(this.guests, celebration._id, input.responseToken);
    if (known && input.responseToken) {
      return { guest: known, isNew: false, via: 'public', responseToken: input.responseToken };
    }
    const name = blankToNull(input.name);
    const phone = blankToNull(input.phone);
    const email = blankToNull(input.email);
    const issues: { path: string; message: string }[] = [];
    if (!name) issues.push({ path: '/name', message: 'your name is required' });
    if (!phone && !email) issues.push({ path: '/phone', message: 'phone or email is required' });
    if (!name || issues.length > 0) throw errors.validation('Tell the couple who you are', issues);
    const existing = await this.guests.summaries(celebration._id);
    if (existing.length >= MAX_GUESTS_PER_CELEBRATION) {
      throw errors.limitReached('This registry cannot take more guests');
    }
    const duplicateOf = indexGuests(existing).find({ name, phone, email });
    const { guest, token } = buildPublicGuest(
      celebration._id,
      { name, phone, email },
      // Not an RSVP: no events answered. [] means "all events", as for any guest the couple adds.
      { eventIds: [], partySizeMax: 1, duplicateOf, now },
    );
    return { guest, isNew: true, via: 'public', responseToken: token };
  }

  private async repeatOf(r: ReservationDoc): Promise<ReserveResult> {
    const [dto] = await this.publicDtos([r]);
    return { created: false, body: { reservation: dto!, manageToken: null, responseToken: null } };
  }

  private async publicDtos(rows: ReservationDoc[]): Promise<PublicReservationDto[]> {
    const names = new Map(
      (await this.repo.findItems(uniqueIds(rows.map((r) => r.itemId)))).map((i) => [
        i._id.toHexString(),
        i.name,
      ]),
    );
    return rows.map((r) => toPublicReservationDto(r, names.get(r.itemId.toHexString()) ?? ''));
  }
}

/**
 * When a guest is deleted (stage 3 route), their active reservations are cancelled by the couple and
 * the units go back, inside the guest delete's transaction. Cancelled and delivered rows stay for the
 * couple's history (the owner list shows them with guest: null).
 */
export async function cancelGuestReservations(
  ctx: AppContext,
  guestId: ObjectId,
  celebrationId: ObjectId,
  session: TxSession,
): Promise<void> {
  const repo = new RegistryRepo(ctx.db);
  const now = ctx.now();
  for (const r of await repo.activeForGuest(guestId, celebrationId, session)) {
    const cancelled = await repo.leaveActive(
      { _id: r._id },
      { status: 'cancelled', cancelledBy: 'couple', updatedAt: now },
      session,
    );
    if (cancelled) await repo.releaseUnits(r.itemId, r.quantity, session);
  }
}

// --- pure helpers ----------------------------------------------------------------------------------

function isRegistryOpen(c: CelebrationDoc | null): c is CelebrationDoc {
  return c?.status === 'published' && c.gifts?.physical === true;
}

function perGuestLimit(alreadyReserved: number): AppError {
  return new AppError(
    409,
    'limit_reached',
    `At most ${MAX_PER_GUEST_PER_ITEM} of one gift per guest (you have ${alreadyReserved})`,
    { details: { maxPerGuest: MAX_PER_GUEST_PER_ITEM, alreadyReserved } },
  );
}

/** What a honeypot hit gets back: a believable 201, with nothing looked up or stored. */
function fakeReservation(input: ReserveInput): ReserveResult {
  return {
    created: true,
    body: {
      reservation: {
        id: newId().toHexString(),
        itemId: input.itemId,
        itemName: '',
        quantity: input.quantity,
        status: 'active',
      },
      manageToken: randomToken(MANAGE_TOKEN_BYTES),
      responseToken: input.token === undefined ? randomToken(RESPONSE_TOKEN_BYTES) : null,
    },
  };
}

function itemVersionConflict(current: RegistryItemDoc) {
  return errors.versionConflict(`The gift changed (now at version ${current.version})`, {
    item: toRegistryItemDto(current),
  });
}

function uniqueIds(ids: ObjectId[]): ObjectId[] {
  const seen = new Set<string>();
  return ids.filter((id) => {
    const k = id.toHexString();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
