import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import type { CelebrationDoc, CelebrationEventDoc, CelebrationScheduleItem } from '../../db/types.js';
import { errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { canonicalTimeZone } from '../../lib/time.js';
import { isDuplicateKey } from '../auth/service.js';
import { CelebrationAccess, type CelebrationRole, type ManagedCelebration } from './access.js';
import { toCelebrationDto, toCelebrationEventDto } from './dto.js';
import { siteLinksOf } from './media-service.js';
import { discardMedia } from './media-store.js';
import { CelebrationRepo, deleteCelebrationsCascade } from './repo.js';
import {
  type CelebrationDto,
  type CelebrationEventDto,
  CONTRIBUTOR_VISIBILITY,
  type CreateCelebrationInput,
  type CreateEventInput,
  DEFAULT_TEMPLATE_ID,
  DEFAULT_TIME_ZONE,
  MAX_CELEBRATIONS_PER_OWNER,
  MAX_EVENTS_PER_CELEBRATION,
  type PatchCelebrationInput,
  type PatchEventInput,
} from './schemas.js';
import {
  firstFree,
  isReservedCelebrationSlug,
  isReservedEventSlug,
  slugFromKind,
  slugFromNames,
} from './slugs.js';
import { assertSelectableTemplate, templateSettingsIssues } from './templates.js';

/** Without expectedVersion, a PATCH that loses a compare-and-set race is re-applied on fresh state. */
const MAX_PATCH_ATTEMPTS = 5;
/** A derived slug that loses an insert race to the unique index is derived again. */
const MAX_SLUG_ATTEMPTS = 5;

/**
 * Celebrations (wedding and event websites) and their events. Not couple-scoped: the caller only
 * needs an account; CelebrationAccess decides who may manage what. Nothing here emits couple sync
 * events (the app does not know celebrations yet).
 */
export class CelebrationService {
  private readonly repo: CelebrationRepo;
  readonly access: CelebrationAccess;

  constructor(private readonly ctx: AppContext) {
    this.repo = new CelebrationRepo(ctx.db);
    this.access = new CelebrationAccess(ctx.db);
  }

  // --- celebrations ----------------------------------------------------------------------------

  async list(userId: string): Promise<{ items: CelebrationDto[] }> {
    const scope = await this.access.scope(userId);
    const rows = await this.repo.listByOwners(scope.ownerIds);
    return { items: rows.map((c) => toCelebrationDto(c, this.access.roleOf(scope, c) ?? 'owner')) };
  }

  async slugAvailable(slug: string): Promise<{ available: boolean; suggestion?: string }> {
    const reserved = isReservedCelebrationSlug(slug);
    if (!reserved && !(await this.repo.slugExists(slug))) return { available: true };
    return { available: false, suggestion: await this.suggestCelebrationSlug(slug) };
  }

  async create(userId: string, input: CreateCelebrationInput): Promise<{ celebration: CelebrationDto }> {
    const me = new ObjectId(userId);
    await this.access.scope(userId); // the account must still exist
    // Stage 11: a premium template is "Coming soon" (409 template_coming_soon), whoever asks.
    if (input.templateId !== undefined) assertSelectableTemplate(input.templateId);
    if ((await this.repo.countByOwner(me)) >= MAX_CELEBRATIONS_PER_OWNER) {
      throw errors.limitReached(`At most ${MAX_CELEBRATIONS_PER_OWNER} celebrations per account`);
    }
    if (input.slug !== undefined) await this.assertCelebrationSlugFree(input.slug);

    const now = this.ctx.now();
    const partnerNames = { a: input.partnerNames.a, b: input.partnerNames.b };
    for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt++) {
      const slug =
        input.slug ?? (await this.suggestCelebrationSlug(slugFromNames(partnerNames.a, partnerNames.b)));
      const doc: CelebrationDoc = {
        _id: newId(),
        ownerUserId: me,
        slug,
        title: input.title,
        partnerNames,
        story: blankToNull(input.story),
        status: 'draft',
        templateId: input.templateId ?? DEFAULT_TEMPLATE_ID,
        templateSettings: {},
        personalLinks: false,
        presence: { enabled: false, message: null },
        gifts: { money: false, physical: false },
        contributorVisibility: CONTRIBUTOR_VISIBILITY,
        timeZone: input.timeZone ? canonicalTimeZone(input.timeZone) : DEFAULT_TIME_ZONE,
        publishedAt: null,
        version: 1,
        updatedBy: me,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await this.repo.insert(doc);
        return { celebration: toCelebrationDto(doc, 'owner') };
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        // Someone took the address between the check and the insert.
        if (input.slug !== undefined) throw errors.slugTaken(await this.suggestCelebrationSlug(input.slug));
      }
    }
    throw errors.conflict('Could not find a free address; try again');
  }

  async get(
    userId: string,
    id: ObjectId,
  ): Promise<{ celebration: CelebrationDto; events: CelebrationEventDto[] }> {
    const { celebration, role } = await this.access.require(userId, id);
    const events = await this.repo.listEvents(celebration._id);
    return { celebration: toCelebrationDto(celebration, role), events: events.map(toCelebrationEventDto) };
  }

  async update(
    userId: string,
    id: ObjectId,
    patch: PatchCelebrationInput,
  ): Promise<{ celebration: CelebrationDto }> {
    const managed = await this.access.require(userId, id);
    // Stage 11: a premium template is "Coming soon"; nothing of this PATCH is stored.
    if (patch.templateId !== undefined) assertSelectableTemplate(patch.templateId);
    const result = await this.applyAtVersion(managed, patch.expectedVersion, async (current) => {
      const set: Partial<CelebrationDoc> = {};
      if (patch.title !== undefined) set.title = patch.title;
      if (patch.partnerNames !== undefined) {
        set.partnerNames = {
          a: patch.partnerNames.a ?? current.partnerNames.a,
          b: patch.partnerNames.b ?? current.partnerNames.b,
        };
      }
      if (patch.slug !== undefined && patch.slug !== current.slug) {
        if (current.status === 'published') throw errors.slugLocked();
        await this.assertCelebrationSlugFree(patch.slug);
        set.slug = patch.slug;
      }
      if (patch.story !== undefined) set.story = blankToNull(patch.story);
      if (patch.personalLinks !== undefined) set.personalLinks = patch.personalLinks;
      if (patch.presence !== undefined) {
        set.presence = {
          enabled: patch.presence.enabled ?? current.presence.enabled,
          message:
            patch.presence.message === undefined
              ? current.presence.message
              : blankToNull(patch.presence.message),
        };
      }
      if (patch.gifts !== undefined) {
        set.gifts = {
          money: patch.gifts.money ?? current.gifts.money,
          physical: patch.gifts.physical ?? current.gifts.physical,
        };
      }
      if (patch.upi !== undefined) {
        set.upi = {
          upiId: patch.upi.upiId === undefined ? (current.upi?.upiId ?? null) : blankToNull(patch.upi.upiId),
          payeeName:
            patch.upi.payeeName === undefined
              ? (current.upi?.payeeName ?? null)
              : blankToNull(patch.upi.payeeName),
          qrMediaId: current.upi?.qrMediaId ?? null,
        };
      }
      // Money gifts go straight to the couple's own UPI, so they need a UPI ID or QR. Checked when this
      // change turns money on or touches the UPI (a site that turned money on before stage 7 keeps
      // working for every other edit). Inside the compare-and-set, so a racing QR removal is caught too.
      if (patch.gifts?.money === true || patch.upi !== undefined) {
        const moneyOn = set.gifts?.money ?? current.gifts.money;
        if (moneyOn && !hasUpiDestination(set.upi ?? current.upi)) throw errors.upiMissing();
      }
      // The schema accepts only 'anonymous'; writing it gives an older document the field.
      if (patch.contributorVisibility !== undefined) set.contributorVisibility = CONTRIBUTOR_VISIBILITY;
      if (patch.timeZone !== undefined) set.timeZone = canonicalTimeZone(patch.timeZone);
      if (patch.templateId !== undefined) set.templateId = patch.templateId;
      if (patch.templateSettings !== undefined) set.templateSettings = patch.templateSettings;
      // The effective template's own rules (known keys only; unknown keys are kept). Checked when the
      // settings change, or when the template changes and the stored settings would carry over.
      if (patch.templateSettings !== undefined || (set.templateId && set.templateId !== current.templateId)) {
        const issues = templateSettingsIssues(
          set.templateId ?? current.templateId,
          set.templateSettings ?? current.templateSettings,
        );
        if (issues.length > 0) throw errors.validation(`${issues[0]!.path}: ${issues[0]!.message}`, issues);
      }
      // Stage 10: back to the template's own artwork; the cover item goes once this change is stored.
      if (patch.cover === null) set.cover = null;
      return set;
    });
    if (patch.cover === null) {
      const covers = await this.ctx.db.celebrationMedia
        .find({ celebrationId: managed.celebration._id, album: 'cover', status: { $ne: 'deleted' } })
        .toArray();
      await discardMedia(this.mediaStore(), covers);
    }
    return result;
  }

  private mediaStore() {
    return { db: this.ctx.db, storage: this.ctx.storage, logger: this.ctx.logger, now: this.ctx.now };
  }

  /**
   * Stage 7: sets (a ready QR's media id) or clears (null) celebration.upi.qrMediaId with the same
   * compare-and-set as PATCH, bumping version. Clearing it while money gifts are on and no UPI ID is
   * set is 409 upi_missing: the money switch is never turned off behind the couple's back.
   */
  async setUpiQr(
    managed: ManagedCelebration,
    qrMediaId: ObjectId | null,
  ): Promise<{ celebration: CelebrationDto; previousQrMediaId: ObjectId | null }> {
    let previous: ObjectId | null = null;
    const result = await this.applyAtVersion(managed, undefined, async (current) => {
      previous = current.upi?.qrMediaId ?? null;
      const upi = {
        upiId: current.upi?.upiId ?? null,
        payeeName: current.upi?.payeeName ?? null,
        qrMediaId,
      };
      if (current.gifts.money && !hasUpiDestination(upi)) throw errors.upiMissing();
      return { upi };
    });
    return { celebration: result.celebration, previousQrMediaId: previous };
  }

  /** Needs at least one event (422 no_events). `publishedAt` is set by the first publish only. */
  async publish(userId: string, id: ObjectId): Promise<{ celebration: CelebrationDto }> {
    const managed = await this.access.require(userId, id);
    if (managed.celebration.status === 'published') {
      return { celebration: toCelebrationDto(managed.celebration, managed.role) };
    }
    if ((await this.repo.countEvents(managed.celebration._id)) === 0) throw errors.noEvents();
    return this.applyAtVersion(managed, undefined, async (current, now) => ({
      status: 'published',
      publishedAt: current.publishedAt ?? now,
    }));
  }

  /** Back to draft; the public pages answer 404 again. `publishedAt` is kept. */
  async unpublish(userId: string, id: ObjectId): Promise<{ celebration: CelebrationDto }> {
    const managed = await this.access.require(userId, id);
    if (managed.celebration.status === 'draft') {
      return { celebration: toCelebrationDto(managed.celebration, managed.role) };
    }
    return this.applyAtVersion(managed, undefined, async () => ({ status: 'draft' }));
  }

  /** Owner only (the partner gets 403); deletes the events too. */
  async delete(userId: string, id: ObjectId): Promise<void> {
    const { celebration } = await this.access.requireOwner(userId, id);
    await deleteCelebrationsCascade(this.ctx.db, [celebration._id], this.ctx.storage);
  }

  // --- events ----------------------------------------------------------------------------------

  async createEvent(
    userId: string,
    id: ObjectId,
    input: CreateEventInput,
  ): Promise<{ event: CelebrationEventDto }> {
    const { celebration, scope } = await this.access.require(userId, id);
    const startsAt = new Date(input.startsAt);
    const endsAt = input.endsAt ? new Date(input.endsAt) : null;
    checkEndsAt(startsAt, endsAt);
    if ((await this.repo.countEvents(celebration._id)) >= MAX_EVENTS_PER_CELEBRATION) {
      throw errors.limitReached(`At most ${MAX_EVENTS_PER_CELEBRATION} events per celebration`);
    }
    if (input.slug !== undefined) await this.assertEventSlugFree(celebration._id, input.slug);

    const now = this.ctx.now();
    for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt++) {
      const slug = input.slug ?? (await this.suggestEventSlug(celebration._id, slugFromKind(input.kind)));
      const doc: CelebrationEventDoc = {
        _id: newId(),
        celebrationId: celebration._id,
        slug,
        kind: input.kind,
        title: input.title,
        description: blankToNull(input.description),
        startsAt,
        endsAt,
        venue: {
          name: blankToNull(input.venue?.name),
          address: blankToNull(input.venue?.address),
          mapUrl: input.venue?.mapUrl ?? null,
        },
        schedule: toSchedule(input.schedule ?? []),
        dressCode: blankToNull(input.dressCode),
        rsvpOpen: input.rsvpOpen ?? false,
        rsvpDeadline: input.rsvpDeadline ? new Date(input.rsvpDeadline) : null,
        order: await this.repo.nextOrder(celebration._id),
        version: 1,
        updatedBy: scope.me,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await this.repo.insertEvent(doc);
        if (doc.venue.mapUrl) siteLinksOf(this.ctx).syncSoon(celebration._id);
        return { event: toCelebrationEventDto(doc) };
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        if (input.slug !== undefined) {
          throw errors.slugTaken(await this.suggestEventSlug(celebration._id, input.slug));
        }
      }
    }
    throw errors.conflict('Could not find a free address; try again');
  }

  async updateEvent(
    userId: string,
    id: ObjectId,
    eventId: ObjectId,
    patch: PatchEventInput,
  ): Promise<{ event: CelebrationEventDto }> {
    const { celebration, scope } = await this.access.require(userId, id);
    for (let attempt = 0; attempt < MAX_PATCH_ATTEMPTS; attempt++) {
      const current = await this.repo.findEvent(eventId, celebration._id);
      if (!current) throw errors.notFound('Event');
      if (patch.expectedVersion !== undefined && patch.expectedVersion !== current.version) {
        throw eventVersionConflict(current);
      }
      const now = this.ctx.now();
      const set: Partial<CelebrationEventDoc> = { updatedAt: now, updatedBy: scope.me };
      if (patch.kind !== undefined) set.kind = patch.kind;
      if (patch.title !== undefined) set.title = patch.title;
      if (patch.startsAt !== undefined) set.startsAt = new Date(patch.startsAt);
      if (patch.description !== undefined) set.description = blankToNull(patch.description);
      if (patch.endsAt !== undefined) set.endsAt = patch.endsAt === null ? null : new Date(patch.endsAt);
      if (patch.venue !== undefined) {
        set.venue = {
          name: patch.venue.name === undefined ? current.venue.name : blankToNull(patch.venue.name),
          address:
            patch.venue.address === undefined ? current.venue.address : blankToNull(patch.venue.address),
          mapUrl: patch.venue.mapUrl === undefined ? current.venue.mapUrl : patch.venue.mapUrl,
        };
      }
      if (patch.schedule !== undefined) set.schedule = toSchedule(patch.schedule);
      if (patch.dressCode !== undefined) set.dressCode = blankToNull(patch.dressCode);
      if (patch.rsvpOpen !== undefined) set.rsvpOpen = patch.rsvpOpen;
      if (patch.rsvpDeadline !== undefined) {
        set.rsvpDeadline = patch.rsvpDeadline === null ? null : new Date(patch.rsvpDeadline);
      }
      if (patch.slug !== undefined && patch.slug !== current.slug) {
        await this.assertEventSlugFree(celebration._id, patch.slug);
        set.slug = patch.slug;
      }
      if (patch.invitation !== undefined) {
        // Stage 10: mediaIds are the ready invitation items in album order; 'media' needs at least one.
        const items = await this.ctx.db.celebrationMedia
          .find(
            { celebrationId: celebration._id, album: 'invitation', eventId, status: 'ready' },
            { projection: { _id: 1 } },
          )
          .sort({ order: 1, _id: 1 })
          .toArray();
        if (patch.invitation.mode === 'media' && items.length === 0) throw errors.invitationEmpty();
        set.invitation = { mode: patch.invitation.mode, mediaIds: items.map((m) => m._id) };
      }
      const merged = { ...current, ...set };
      checkEndsAt(merged.startsAt, merged.endsAt);

      let updated: CelebrationEventDoc | null;
      try {
        updated = await this.repo.patchEventAtVersion(eventId, celebration._id, current.version, set);
      } catch (err) {
        if (isDuplicateKey(err) && set.slug !== undefined) {
          throw errors.slugTaken(await this.suggestEventSlug(celebration._id, set.slug));
        }
        throw err;
      }
      if (!updated) {
        if (patch.expectedVersion !== undefined) {
          const fresh = await this.repo.findEvent(eventId, celebration._id);
          if (!fresh) throw errors.notFound('Event');
          throw eventVersionConflict(fresh);
        }
        continue;
      }
      if (patch.venue?.mapUrl !== undefined) siteLinksOf(this.ctx).syncSoon(celebration._id);
      return { event: toCelebrationEventDto(updated) };
    }
    throw errors.conflict('The event is being edited concurrently; try again');
  }

  async deleteEvent(userId: string, id: ObjectId, eventId: ObjectId): Promise<void> {
    const { celebration } = await this.access.require(userId, id);
    if (!(await this.repo.deleteEvent(eventId, celebration._id))) throw errors.notFound('Event');
    // Stage 10: its invitation items go too, objects included.
    const invitation = await this.ctx.db.celebrationMedia
      .find({ celebrationId: celebration._id, eventId, status: { $ne: 'deleted' } })
      .toArray();
    await discardMedia(this.mediaStore(), invitation);
    siteLinksOf(this.ctx).syncSoon(celebration._id);
  }

  /**
   * `ids` must name every event of the celebration exactly once (400 otherwise). Each event's
   * `order` becomes its index. Order is not a PATCH field, so this does not change `version`.
   */
  async reorderEvents(
    userId: string,
    id: ObjectId,
    ids: string[],
  ): Promise<{ events: CelebrationEventDto[] }> {
    const { celebration, scope } = await this.access.require(userId, id);
    const events = await this.repo.listEvents(celebration._id);
    const known = new Set(events.map((e) => e._id.toHexString()));
    const seen = new Set<string>();
    ids.forEach((eid, i) => {
      if (seen.has(eid)) {
        throw errors.validation('Each event id must appear once', [
          { path: `/ids/${i}`, message: 'duplicate id' },
        ]);
      }
      seen.add(eid);
      if (!known.has(eid)) {
        throw errors.validation('Not an event of this celebration', [
          { path: `/ids/${i}`, message: 'unknown event id' },
        ]);
      }
    });
    if (seen.size !== known.size) {
      throw errors.validation('ids must list every event of the celebration', [
        { path: '/ids', message: `expected ${known.size} ids, got ${seen.size}` },
      ]);
    }
    await this.repo.setOrder(
      celebration._id,
      ids.map((eid, order) => ({ id: new ObjectId(eid), order })),
      this.ctx.now(),
      scope.me,
    );
    return { events: (await this.repo.listEvents(celebration._id)).map(toCelebrationEventDto) };
  }

  // --- helpers ---------------------------------------------------------------------------------

  /**
   * Compare-and-set on the celebration's `version`. `build` may throw (validation, slug checks).
   * With expectedVersion a stale version is a 409 version_conflict carrying the current celebration;
   * without it, a lost race is retried on fresh state.
   */
  private async applyAtVersion(
    managed: ManagedCelebration,
    expectedVersion: number | undefined,
    build: (current: CelebrationDoc, now: Date) => Promise<Partial<CelebrationDoc>>,
  ): Promise<{ celebration: CelebrationDto }> {
    const { role, scope } = managed;
    let current: CelebrationDoc | null = managed.celebration;
    for (let attempt = 0; attempt < MAX_PATCH_ATTEMPTS; attempt++) {
      if (attempt > 0) current = await this.repo.findById(managed.celebration._id);
      if (!current) throw errors.notFound('Celebration');
      if (expectedVersion !== undefined && expectedVersion !== current.version) {
        throw celebrationVersionConflict(current, role);
      }
      const now = this.ctx.now();
      const set: Partial<CelebrationDoc> = {
        ...(await build(current, now)),
        updatedAt: now,
        updatedBy: scope.me,
      };
      let updated: CelebrationDoc | null;
      try {
        updated = await this.repo.patchAtVersion(current._id, current.version, set);
      } catch (err) {
        if (isDuplicateKey(err) && set.slug !== undefined) {
          throw errors.slugTaken(await this.suggestCelebrationSlug(set.slug));
        }
        throw err;
      }
      if (updated) return { celebration: toCelebrationDto(updated, role) };
      if (expectedVersion !== undefined) {
        const fresh = await this.repo.findById(current._id);
        if (!fresh) throw errors.notFound('Celebration');
        throw celebrationVersionConflict(fresh, role);
      }
    }
    throw errors.conflict('The celebration is being edited concurrently; try again');
  }

  private async assertCelebrationSlugFree(slug: string): Promise<void> {
    if (isReservedCelebrationSlug(slug) || (await this.repo.slugExists(slug))) {
      throw errors.slugTaken(await this.suggestCelebrationSlug(slug));
    }
  }

  private async suggestCelebrationSlug(base: string): Promise<string> {
    return firstFree(base, await this.repo.takenCelebrationSlugs(base), isReservedCelebrationSlug);
  }

  private async assertEventSlugFree(celebrationId: ObjectId, slug: string): Promise<void> {
    if (isReservedEventSlug(slug)) {
      throw errors.validation('That address is reserved for a page of the site', [
        { path: '/slug', message: 'reserved address' },
      ]);
    }
    if (await this.repo.findEventBySlug(celebrationId, slug)) {
      throw errors.slugTaken(await this.suggestEventSlug(celebrationId, slug));
    }
  }

  private async suggestEventSlug(celebrationId: ObjectId, base: string): Promise<string> {
    return firstFree(base, await this.repo.takenEventSlugs(celebrationId, base), isReservedEventSlug);
  }
}

/** Whether money gifts have somewhere to go: the couple's UPI ID or an uploaded QR. */
export function hasUpiDestination(upi: CelebrationDoc['upi']): boolean {
  return Boolean(upi?.upiId) || Boolean(upi?.qrMediaId);
}

function blankToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value.trim() === '' ? null : value;
}

function toSchedule(
  items: { time: string; title: string; note?: string | null | undefined }[],
): CelebrationScheduleItem[] {
  return items.map((s) => ({ time: s.time, title: s.title, note: blankToNull(s.note) }));
}

function checkEndsAt(startsAt: Date, endsAt: Date | null): void {
  if (endsAt && endsAt.getTime() < startsAt.getTime()) {
    throw errors.validation('endsAt must be on or after startsAt', [
      { path: '/endsAt', message: 'before startsAt' },
    ]);
  }
}

function celebrationVersionConflict(current: CelebrationDoc, role: CelebrationRole) {
  return errors.versionConflict(`The celebration changed (now at version ${current.version})`, {
    celebration: toCelebrationDto(current, role),
  });
}

function eventVersionConflict(current: CelebrationEventDoc) {
  return errors.versionConflict(`The event changed (now at version ${current.version})`, {
    event: toCelebrationEventDto(current),
  });
}
