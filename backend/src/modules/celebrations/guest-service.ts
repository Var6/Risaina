import { ObjectId } from 'mongodb';
import type { z } from 'zod';
import type { AppContext } from '../../app-context.js';
import { withTransaction } from '../../db/transactions.js';
import type { GuestDoc } from '../../db/types.js';
import { randomToken, sha256Hex } from '../../lib/crypto.js';
import { errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { isDuplicateKey } from '../auth/service.js';
import { CelebrationAccess } from './access.js';
import { toGuestDto, toPublicCelebrationDto, toPublicEventDto, toPublicGuestDto } from './dto.js';
import { detachGuestPledges } from './gift-service.js';
import { encodeGuestCursor, GuestRepo } from './guest-repo.js';
import {
  type CreateGuestInput,
  type GuestDto,
  INVITE_TOKEN_BYTES,
  INVITE_TOKEN_PATTERN,
  MAX_GUESTS_PER_CELEBRATION,
  type PatchGuestInput,
  type PersonalInvitationResponse,
} from './guest-schemas.js';
import { loadPublicSiteMedia } from './public-media.js';
import { cancelGuestReservations } from './registry-service.js';
import { CelebrationRepo } from './repo.js';
import { RsvpRepo } from './rsvp-repo.js';
import { RsvpService } from './rsvp-service.js';

/** Without expectedVersion, a PATCH that loses a compare-and-set race is re-applied on fresh state. */
const MAX_PATCH_ATTEMPTS = 5;
/** A fresh 192-bit token colliding is practically impossible; retry anyway rather than fail. */
const MAX_TOKEN_ATTEMPTS = 3;

/**
 * Guests of a celebration and their personal invitation links (stage 3, decision D5). Owner routes
 * use CelebrationAccess (owner or active-couple partner; anyone else 404). The personal page is
 * public and shows only guest-safe fields (decision D6).
 */
export class GuestService {
  private readonly repo: GuestRepo;
  private readonly celebrations: CelebrationRepo;
  private readonly access: CelebrationAccess;

  constructor(private readonly ctx: AppContext) {
    this.repo = new GuestRepo(ctx.db);
    this.celebrations = new CelebrationRepo(ctx.db);
    this.access = new CelebrationAccess(ctx.db);
  }

  async list(
    userId: string,
    id: ObjectId,
    query: { cursor?: string | undefined; limit: number; q?: string | undefined },
  ): Promise<{ items: GuestDto[]; nextCursor: string | null }> {
    const { celebration } = await this.access.require(userId, id);
    const rows = await this.repo.page(celebration._id, query.limit, query.cursor, query.q || undefined);
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const last = page.at(-1);
    return { items: page.map(toGuestDto), nextCursor: hasMore && last ? encodeGuestCursor(last) : null };
  }

  async create(userId: string, id: ObjectId, input: CreateGuestInput): Promise<{ guest: GuestDto }> {
    const { celebration, scope } = await this.access.require(userId, id);
    const eventIds = await this.checkEventIds(celebration._id, input.eventIds ?? []);
    if ((await this.repo.count(celebration._id)) >= MAX_GUESTS_PER_CELEBRATION) {
      throw errors.limitReached(`At most ${MAX_GUESTS_PER_CELEBRATION} guests per celebration`);
    }
    const now = this.ctx.now();
    const doc: GuestDoc = {
      _id: newId(),
      celebrationId: celebration._id,
      name: input.name,
      phone: blankToNull(input.phone),
      email: emailOrNull(input.email),
      household: blankToNull(input.household),
      partySizeMax: input.partySizeMax ?? 1,
      eventIds,
      openedAt: null,
      lastOpenedAt: null,
      openCount: 0,
      source: 'manual',
      notes: blankToNull(input.notes),
      version: 1,
      updatedBy: scope.me,
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.insert(doc);
    return { guest: toGuestDto(doc) };
  }

  async update(
    userId: string,
    id: ObjectId,
    guestId: ObjectId,
    patch: PatchGuestInput,
  ): Promise<{ guest: GuestDto }> {
    const { celebration, scope } = await this.access.require(userId, id);
    const eventIds =
      patch.eventIds === undefined ? undefined : await this.checkEventIds(celebration._id, patch.eventIds);
    for (let attempt = 0; attempt < MAX_PATCH_ATTEMPTS; attempt++) {
      const current = await this.repo.find(guestId, celebration._id);
      if (!current) throw errors.notFound('Guest');
      if (patch.expectedVersion !== undefined && patch.expectedVersion !== current.version) {
        throw guestVersionConflict(current);
      }
      const now = this.ctx.now();
      const set: Partial<GuestDoc> = { updatedAt: now, updatedBy: scope.me };
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.phone !== undefined) set.phone = blankToNull(patch.phone);
      if (patch.email !== undefined) set.email = emailOrNull(patch.email);
      if (patch.household !== undefined) set.household = blankToNull(patch.household);
      if (patch.partySizeMax !== undefined) set.partySizeMax = patch.partySizeMax;
      if (eventIds !== undefined) set.eventIds = eventIds;
      if (patch.notes !== undefined) set.notes = blankToNull(patch.notes);

      const updated = await this.repo.patchAtVersion(guestId, celebration._id, current.version, set);
      if (updated) return { guest: toGuestDto(updated) };
      if (patch.expectedVersion !== undefined) {
        const fresh = await this.repo.find(guestId, celebration._id);
        if (!fresh) throw errors.notFound('Guest');
        throw guestVersionConflict(fresh);
      }
    }
    throw errors.conflict('The guest is being edited concurrently; try again');
  }

  async delete(userId: string, id: ObjectId, guestId: ObjectId): Promise<void> {
    const { celebration } = await this.access.require(userId, id);
    await withTransaction(this.ctx.mongoDb.client, async (session) => {
      if (!(await this.repo.delete(guestId, celebration._id, session))) throw errors.notFound('Guest');
      // Their answers go with them (stage 5).
      await new RsvpRepo(this.ctx.db).deleteForGuest(guestId, celebration._id, session);
      // Their active gift reservations are cancelled and the units freed (stage 6).
      await cancelGuestReservations(this.ctx, guestId, celebration._id, session);
      // Their money pledges stay for the couple's history, without the guest (stage 7).
      await detachGuestPledges(this.ctx, guestId, celebration._id, session);
    });
  }

  /**
   * Creates the guest's personal link, or replaces it: the old token stops working at once. The
   * token is returned only here; the server keeps its SHA-256.
   */
  async createLink(userId: string, id: ObjectId, guestId: ObjectId): Promise<{ url: string; token: string }> {
    const { celebration, scope } = await this.access.require(userId, id);
    for (let attempt = 0; attempt < MAX_TOKEN_ATTEMPTS; attempt++) {
      const token = randomToken(INVITE_TOKEN_BYTES);
      try {
        const updated = await this.repo.setLink(
          guestId,
          celebration._id,
          sha256Hex(token),
          this.ctx.now(),
          scope.me,
        );
        if (!updated) throw errors.notFound('Guest');
        return { url: `${this.ctx.env.publicSiteUrl}/i/${token}`, token };
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
      }
    }
    throw errors.conflict('Could not make a link; try again');
  }

  async removeLink(userId: string, id: ObjectId, guestId: ObjectId): Promise<void> {
    const { celebration, scope } = await this.access.require(userId, id);
    const updated = await this.repo.clearLink(guestId, celebration._id, this.ctx.now(), scope.me);
    if (!updated) throw errors.notFound('Guest');
  }

  /**
   * The personal page: 404 when the token is malformed, unknown or removed, when the celebration
   * is not published (draft, archived, deleted), or when the couple has turned personal links off.
   * Records the open. Returns only the guest's events (all public events when eventIds is empty).
   */
  async openPersonalLink(token: string): Promise<z.infer<typeof PersonalInvitationResponse>> {
    if (!INVITE_TOKEN_PATTERN.test(token)) throw errors.notFound('Invitation');
    const hash = sha256Hex(token);
    const guest = await this.repo.findByTokenHash(hash);
    if (!guest) throw errors.notFound('Invitation');
    const celebration = await this.celebrations.findById(guest.celebrationId);
    if (celebration?.status !== 'published' || celebration.personalLinks !== true) {
      throw errors.notFound('Invitation');
    }
    const opened = await this.repo.recordOpen(guest._id, hash, this.ctx.now());
    if (!opened) throw errors.notFound('Invitation'); // rotated, removed or deleted meanwhile
    const events = await this.celebrations.listEvents(celebration._id);
    const invited = new Set((opened.eventIds ?? []).map((e) => e.toHexString()));
    const visible = invited.size === 0 ? events : events.filter((e) => invited.has(e._id.toHexString()));
    const media = await loadPublicSiteMedia(this.ctx, celebration);
    return {
      celebration: toPublicCelebrationDto(celebration),
      events: visible.map((e) => toPublicEventDto(e, media.invitationFor(e))),
      guest: toPublicGuestDto(opened),
      responses: await new RsvpService(this.ctx).publicResponses(opened._id, visible),
      cover: media.cover,
      gallery: media.gallery,
      albumLinks: media.albumLinks,
    };
  }

  /** Each id must be an event of this celebration, once (400 otherwise). */
  private async checkEventIds(celebrationId: ObjectId, ids: string[]): Promise<ObjectId[]> {
    if (ids.length === 0) return [];
    const known = new Set(
      (await this.celebrations.listEvents(celebrationId)).map((e) => e._id.toHexString()),
    );
    const seen = new Set<string>();
    ids.forEach((eid, i) => {
      if (seen.has(eid)) {
        throw errors.validation('Each event id must appear once', [
          { path: `/eventIds/${i}`, message: 'duplicate id' },
        ]);
      }
      seen.add(eid);
      if (!known.has(eid)) {
        throw errors.validation('Not an event of this celebration', [
          { path: `/eventIds/${i}`, message: 'unknown event id' },
        ]);
      }
    });
    return ids.map((eid) => new ObjectId(eid));
  }
}

function blankToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value.trim() === '' ? null : value;
}

function emailOrNull(value: string | null | undefined): string | null {
  const v = blankToNull(value);
  return v === null ? null : v.toLowerCase();
}

function guestVersionConflict(current: GuestDoc) {
  return errors.versionConflict(`The guest changed (now at version ${current.version})`, {
    guest: toGuestDto(current),
  });
}
