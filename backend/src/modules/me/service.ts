import { ObjectId } from 'mongodb';
import type { z } from 'zod';
import type { AppContext } from '../../app-context.js';
import type { Preferences, UserDoc } from '../../db/types.js';
import { verifyPassword } from '../../lib/crypto.js';
import { errors } from '../../lib/errors.js';
import { canonicalTimeZone } from '../../lib/time.js';
import { AuthService } from '../auth/service.js';
import {
  toCelebrationDto,
  toCelebrationEventDto,
  toGiftGoalDto,
  toGuestDto,
  toPledgeDto,
  toRegistryItemDto,
  toReservationDto,
  toRsvpDto,
} from '../celebrations/dto.js';
import { GiftRepo } from '../celebrations/gift-repo.js';
import { GuestRepo } from '../celebrations/guest-repo.js';
import { RegistryRepo } from '../celebrations/registry-repo.js';
import { CelebrationRepo, deleteCelebrationsOwnedBy } from '../celebrations/repo.js';
import { RsvpRepo } from '../celebrations/rsvp-repo.js';
import { CoupleService } from '../couples/service.js';
import { isAlive } from '../location/service.js';
import {
  toAlarmDto,
  toCalendarEntryDto,
  toCoupleDto,
  toGameDto,
  toListDto,
  toLiveLocationDto,
  toMemoryDto,
  toMessageDto,
  toMilestoneDto,
  toPartnerDto,
  toPingDto,
  toPreferencesDto,
  toSosDto,
  toUserDto,
  toWidgetBoardDto,
} from '../shared/dto.js';
import type { PreferencesUpdate } from '../shared/schemas.js';
import { MeRepo } from './repo.js';
import type { ExportResponse, MePatch, MeResponse } from './schemas.js';

const EXPORT_LIMIT = 1000;

export class MeService {
  private readonly repo: MeRepo;
  private readonly auth: AuthService;
  private readonly couples: CoupleService;

  constructor(private readonly ctx: AppContext) {
    this.repo = new MeRepo(ctx.db);
    this.auth = new AuthService(ctx);
    this.couples = new CoupleService(ctx);
  }

  private async mustUser(userId: string): Promise<UserDoc> {
    const user = await this.repo.findUser(new ObjectId(userId));
    if (!user) throw errors.unauthorized('Account no longer exists');
    return user;
  }

  async get(userId: string): Promise<z.infer<typeof MeResponse>> {
    const user = await this.mustUser(userId);
    let couple = user.activeCoupleId ? await this.repo.findCouple(user.activeCoupleId) : null;
    let partner: UserDoc | null = null;
    if (couple && couple.status === 'active') {
      const partnerId = couple.memberIds.find((m) => !m.equals(user._id));
      partner = partnerId ? await this.repo.findUser(partnerId) : null;
    } else {
      couple = await this.repo.findPendingCouple(user._id);
    }
    return {
      user: toUserDto(user),
      couple: couple ? toCoupleDto(couple) : null,
      partner: partner ? toPartnerDto(partner) : null,
      preferences: toPreferencesDto(user.preferences),
    };
  }

  async update(userId: string, patch: MePatch) {
    const user = await this.mustUser(userId);
    const set: Partial<UserDoc> = { updatedAt: this.ctx.now() };
    if (patch.displayName !== undefined) set.displayName = patch.displayName;
    if (patch.avatarMediaId !== undefined) {
      if (patch.avatarMediaId === null) {
        set.avatarMediaId = null;
      } else {
        const media = await this.repo.findMedia(new ObjectId(patch.avatarMediaId));
        if (!media?.ownerId.equals(user._id)) throw errors.notFound('Avatar media');
        if (media.category !== 'avatar')
          throw errors.validation('avatarMediaId must reference an avatar upload');
        if (media.status !== 'ready') throw errors.mediaNotReady();
        set.avatarMediaId = media._id;
      }
    }
    if (patch.birthday !== undefined) set.birthday = patch.birthday;
    if (patch.timeZone !== undefined) {
      set.timeZone = patch.timeZone === null ? null : canonicalTimeZone(patch.timeZone);
    }
    if (patch.shareLocalTime !== undefined) set.shareLocalTime = patch.shareLocalTime;
    if (patch.city !== undefined) set.city = patch.city;
    if (patch.shareWeather !== undefined) set.shareWeather = patch.shareWeather;

    const updated = await this.repo.update(user._id, set);
    if (!updated) throw errors.unauthorized();
    // partner.updated whenever a profile field the partner's view derives from actually changed
    if (updated.activeCoupleId && profileChanged(user, updated)) {
      await this.ctx.events.emit({
        coupleId: updated.activeCoupleId,
        type: 'partner.updated',
        actorId: updated._id,
        payload: { partner: toPartnerDto(updated) },
      });
    }
    return { user: toUserDto(updated) };
  }

  async getPreferences(userId: string) {
    const user = await this.mustUser(userId);
    return { preferences: toPreferencesDto(user.preferences) };
  }

  async updatePreferences(userId: string, patch: z.infer<typeof PreferencesUpdate>) {
    const user = await this.mustUser(userId);
    const merged: Preferences = {
      ...user.preferences,
      ...stripUndefined(patch),
      quietHours: { ...user.preferences.quietHours, ...stripUndefined(patch.quietHours ?? {}) },
      widgetPrivacy: { ...user.preferences.widgetPrivacy, ...stripUndefined(patch.widgetPrivacy ?? {}) },
    };
    const updated = await this.repo.setPreferences(user._id, merged, this.ctx.now());
    if (!updated) throw errors.unauthorized();
    return { preferences: toPreferencesDto(updated.preferences) };
  }

  /**
   * DELETE /me: verifies the password (or, for accounts without one, `confirm: "DELETE"`), revokes
   * sessions + devices, ends the couple (which purges all of its data and media, see
   * CoupleService.endCouple) and schedules deletion of any other media the user still owns.
   */
  async deleteAccount(userId: string, proof: { password?: string; confirm?: 'DELETE' }): Promise<void> {
    const user = await this.mustUser(userId);
    if (user.passwordHash) {
      if (proof.password === undefined || !(await verifyPassword(user.passwordHash, proof.password))) {
        throw errors.unauthorized('Incorrect password');
      }
    } else if (proof.confirm !== 'DELETE') {
      throw errors.unauthorized('This account has no password; send confirm: "DELETE"');
    }
    const now = this.ctx.now();

    if (user.activeCoupleId) await this.couples.endCouple(user.activeCoupleId, user._id);
    await this.ctx.db.couples.updateMany(
      { memberIds: user._id, status: 'pending' },
      { $set: { status: 'ended', endedAt: now, endedBy: user._id, updatedAt: now } },
    );
    await this.repo.revokeInvitations(user._id, now);
    await this.repo.scheduleOwnMediaDeletion(user._id, now);
    await this.repo.deleteDeviceTokens(user._id);
    await this.repo.deletePasswordResets(user._id);
    await this.repo.deleteEmailVerifications(user._id);
    await this.repo.deleteWidgetBoards(user._id);
    await this.ctx.db.liveLocations.deleteMany({ userId: user._id }); // safety: any session left over
    // Celebrations the user owns (and everything under them) go with the account; ones owned by the
    // partner stay with the partner.
    await deleteCelebrationsOwnedBy(this.ctx.db, user._id, this.ctx.storage);
    await this.repo.anonymise(user._id, now);
    await this.auth.revokeAllForUser(user._id, 'account_deleted');
  }

  async export(userId: string): Promise<z.infer<typeof ExportResponse>> {
    const user = await this.mustUser(userId);
    const couple = user.activeCoupleId ? await this.repo.findCouple(user.activeCoupleId) : null;
    const coupleId = couple?._id;
    // Each counted section is read with one row more than the file keeps, so `truncated` means a row
    // was really left out. The calendar's cap is also 1000: a couple at the cap gets every entry.
    const read = EXPORT_LIMIT + 1;
    const keep = <T>(rows: T[]): T[] => rows.slice(0, EXPORT_LIMIT);
    const [pings, messages, memories, milestones, lists, boards, sos, games, calendar, alarms] = coupleId
      ? await Promise.all([
          this.repo.pings(coupleId, read),
          this.repo.messages(coupleId, read),
          this.repo.memories(coupleId, read),
          this.repo.milestones(coupleId, read),
          this.repo.lists(coupleId, read),
          this.repo.widgetBoards(coupleId),
          this.repo.sos(coupleId, read),
          this.repo.games(coupleId, read),
          this.repo.calendar(coupleId, read),
          this.repo.alarms(coupleId, EXPORT_LIMIT),
        ])
      : [[], [], [], [], [], [], [], [], [], []];
    // Celebrations I own, with their events (at most 20 per owner); my partner's are theirs to export.
    const celebrationRepo = new CelebrationRepo(this.ctx.db);
    const owned = await celebrationRepo.listByOwners([user._id]);
    const eventsOf = await celebrationRepo.eventsByCelebration(owned.map((c) => c._id));
    // ... and their guest lists (at most 2,000 per celebration; never link tokens or hashes)
    const guestsOf = await new GuestRepo(this.ctx.db).byCelebration(owned.map((c) => c._id));
    // ... and every answer (stage 5)
    const rsvpsOf = await new RsvpRepo(this.ctx.db).byCelebration(owned.map((c) => c._id));
    // ... and the gift registry with every reservation (stage 6; never manage tokens or their hashes)
    const registry = new RegistryRepo(this.ctx.db);
    const itemsOf = await registry.itemsByCelebration(owned.map((c) => c._id));
    const reservationsOf = await registry.reservationsByCelebration(owned.map((c) => c._id));
    // ... and money gift goals with every pledge (stage 7; never manage tokens, hashes or idempotency keys)
    const gifts = new GiftRepo(this.ctx.db);
    const goalsOf = await gifts.goalsByCelebration(owned.map((c) => c._id));
    const pledgesOf = await gifts.pledgesByCelebration(owned.map((c) => c._id));
    // safety: only my own current session (the server keeps no location history at all)
    const myLive = coupleId
      ? await this.ctx.db.liveLocations.findOne({ coupleId, userId: user._id, live: true })
      : null;
    return {
      exportedAt: this.ctx.now().toISOString(),
      user: toUserDto(user),
      couple: couple ? toCoupleDto(couple) : null,
      pings: keep(pings).map(toPingDto),
      // view-once photos keep their row but never expose a media reference in an export
      messages: keep(messages).map((m) =>
        m.viewOnce ? { ...toMessageDto(m), mediaId: null } : toMessageDto(m),
      ),
      memories: keep(memories).map(toMemoryDto),
      milestones: keep(milestones).map(toMilestoneDto),
      lists: keep(lists).map(toListDto),
      sos: keep(sos).map(toSosDto),
      games: keep(games).map((g) => toGameDto(g, userId)),
      widgetBoards: boards.map(toWidgetBoardDto),
      liveLocation: myLive && isAlive(myLive, this.ctx.now()) ? toLiveLocationDto(myLive) : null,
      calendar: keep(calendar).map(toCalendarEntryDto),
      alarms: alarms.map(toAlarmDto),
      celebrations: owned.map((c) => ({
        celebration: toCelebrationDto(c, 'owner'),
        events: (eventsOf.get(c._id.toHexString()) ?? []).map(toCelebrationEventDto),
        guests: (guestsOf.get(c._id.toHexString()) ?? []).map(toGuestDto),
        rsvps: (rsvpsOf.get(c._id.toHexString()) ?? []).map(toRsvpDto),
        registryItems: (itemsOf.get(c._id.toHexString()) ?? []).map(toRegistryItemDto),
        reservations: (reservationsOf.get(c._id.toHexString()) ?? []).map(toReservationDto),
        giftGoals: (goalsOf.get(c._id.toHexString()) ?? []).map(toGiftGoalDto),
        pledges: (pledgesOf.get(c._id.toHexString()) ?? []).map(toPledgeDto),
      })),
      truncated: [pings, messages, memories, milestones, lists, sos, games, calendar].some(
        (l) => l.length > EXPORT_LIMIT,
      ),
    };
  }
}

function profileChanged(before: UserDoc, after: UserDoc): boolean {
  return (
    before.displayName !== after.displayName ||
    String(before.avatarMediaId ?? null) !== String(after.avatarMediaId ?? null) ||
    (before.birthday ?? null) !== (after.birthday ?? null) ||
    (before.timeZone ?? null) !== (after.timeZone ?? null) ||
    (before.shareLocalTime ?? true) !== (after.shareLocalTime ?? true) ||
    JSON.stringify(before.city ?? null) !== JSON.stringify(after.city ?? null) ||
    (before.shareWeather ?? true) !== (after.shareWeather ?? true)
  );
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}
