import { ObjectId } from 'mongodb';
import type { AppContext } from '../../app-context.js';
import type { CelebrationDoc, CelebrationEventDoc, GuestDoc, RsvpDoc } from '../../db/types.js';
import { randomToken, sha256Hex } from '../../lib/crypto.js';
import { errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { isDuplicateKey } from '../auth/service.js';
import { CelebrationAccess } from './access.js';
import { toCsv } from './csv.js';
import { toPublicRsvpDto, toRsvpDto } from './dto.js';
import { indexGuests } from './guest-match.js';
import { GuestRepo } from './guest-repo.js';
import { INVITE_TOKEN_PATTERN, MAX_GUESTS_PER_CELEBRATION } from './guest-schemas.js';
import { CelebrationRepo } from './repo.js';
import { encodeRsvpCursor, type RsvpAnswer, RsvpRepo } from './rsvp-repo.js';
import {
  MAX_PUBLIC_PARTY_SIZE,
  type OwnerRsvpInput,
  type PersonalRsvpInput,
  type PublicRsvpDto,
  type PublicRsvpInput,
  RESPONSE_TOKEN_BYTES,
  RESPONSE_TOKEN_PATTERN,
  type RsvpAnswerInput,
  type RsvpDto,
} from './rsvp-schemas.js';
import { isValidSlug } from './slugs.js';

/** A fresh 192-bit token colliding is practically impossible; retry anyway rather than fail. */
const MAX_TOKEN_ATTEMPTS = 3;

type Issue = { path: string; message: string };

interface ResolvedAnswer {
  event: CelebrationEventDoc;
  answer: RsvpAnswer;
}

interface RsvpListItem {
  rsvp: RsvpDto;
  guest: {
    id: string;
    name: string;
    household: string | null;
    phone: string | null;
    email: string | null;
    source: string;
    possibleDuplicateOf: string | null;
    possibleDuplicateOfName: string | null;
  };
}

export interface RsvpEventStatsDto {
  eventId: string;
  invitedGuests: number;
  invitedPeople: number;
  responded: number;
  attending: number;
  attendingPeople: number;
  declined: number;
  maybe: number;
  noReply: number;
}

/**
 * RSVPs (stage 5, decision D5): guests answer from the public site (anyone; a guest record is made
 * with source public_rsvp and a response token for the same browser) or from their personal link
 * (one answer per guest per event). The couple sees every answer, with counts, and can record answers
 * themselves. Public answers carry only the guest's own replies (decision D6).
 */
export class RsvpService {
  private readonly repo: RsvpRepo;
  private readonly guests: GuestRepo;
  private readonly celebrations: CelebrationRepo;
  private readonly access: CelebrationAccess;

  constructor(private readonly ctx: AppContext) {
    this.repo = new RsvpRepo(ctx.db);
    this.guests = new GuestRepo(ctx.db);
    this.celebrations = new CelebrationRepo(ctx.db);
    this.access = new CelebrationAccess(ctx.db);
  }

  // --- public --------------------------------------------------------------------------------------

  /**
   * POST /public/rsvp/personal. 404 exactly when GET /public/i/:token would be 404. Only the guest's
   * events, sizes up to their partySizeMax; a resubmission replaces the answer.
   */
  async submitPersonal(input: PersonalRsvpInput): Promise<{ responses: PublicRsvpDto[] }> {
    const now = this.ctx.now();
    if (honeypotFilled(input.website)) return { responses: echo(input.responses, now) };
    const { guest, celebration } = await this.personalGuest(input.token);
    const events = await this.celebrations.listEvents(celebration._id);
    const visible = guestEvents(events, guest);
    const resolved = resolveAnswers(input.responses, events, {
      allowed: new Set(visible.map((e) => e._id.toHexString())),
      maxPartySize: guest.partySizeMax,
      now,
    });
    for (const { event, answer } of resolved) {
      await this.repo.upsert(
        { celebrationId: celebration._id, eventId: event._id, guestId: guest._id },
        answer,
        'personal',
        now,
      );
    }
    return { responses: await this.publicResponses(guest._id, visible) };
  }

  /**
   * POST /public/rsvp. The first reply makes a guest (source public_rsvp) and returns its response
   * token; a reply with a known token of this site updates that guest's answers instead. An unknown or
   * foreign token starts a new reply (the guest may have been deleted by the couple).
   */
  async submitPublic(input: PublicRsvpInput): Promise<{ responseToken: string; responses: PublicRsvpDto[] }> {
    const now = this.ctx.now();
    if (honeypotFilled(input.website)) {
      return { responseToken: randomToken(RESPONSE_TOKEN_BYTES), responses: echo(input.responses, now) };
    }
    const celebration = await this.published(input.slug);
    const events = await this.celebrations.listEvents(celebration._id);
    const resolved = resolveAnswers(input.responses, events, {
      allowed: null,
      maxPartySize: MAX_PUBLIC_PARTY_SIZE,
      now,
    });
    const largest = Math.max(1, ...resolved.map((r) => r.answer.partySize));
    const answeredIds = resolved.map((r) => r.event._id);

    let guest: GuestDoc | null = null;
    let token: string | null = null;
    if (input.responseToken && RESPONSE_TOKEN_PATTERN.test(input.responseToken)) {
      const found = await this.guests.findByResponseTokenHash(sha256Hex(input.responseToken));
      if (found?.celebrationId.equals(celebration._id)) {
        guest = found;
        token = input.responseToken;
        await this.widenPublicGuest(found, answeredIds, largest, now);
      }
    }
    if (!guest || !token) {
      const created = await this.createPublicGuest(celebration, input, answeredIds, largest, now);
      guest = created.guest;
      token = created.token;
    }
    for (const { event, answer } of resolved) {
      await this.repo.upsert(
        { celebrationId: celebration._id, eventId: event._id, guestId: guest._id },
        answer,
        'public',
        now,
      );
    }
    return { responseToken: token, responses: await this.publicResponses(guest._id, events) };
  }

  /** GET /public/rsvp/mine: the reply a browser's response token made, for "You replied: …". */
  async mine(slug: string, token: string): Promise<{ guest: { name: string }; responses: PublicRsvpDto[] }> {
    const celebration = await this.published(slug);
    const guest = RESPONSE_TOKEN_PATTERN.test(token)
      ? await this.guests.findByResponseTokenHash(sha256Hex(token))
      : null;
    if (!guest?.celebrationId.equals(celebration._id)) throw errors.notFound('Reply');
    const events = await this.celebrations.listEvents(celebration._id);
    return { guest: { name: guest.name }, responses: await this.publicResponses(guest._id, events) };
  }

  /** The guest's answers for the personal page (GET /public/i/:token), in event order. */
  async publicResponses(guestId: ObjectId, events: CelebrationEventDoc[]): Promise<PublicRsvpDto[]> {
    const byEvent = new Map((await this.repo.forGuest(guestId)).map((r) => [r.eventId.toHexString(), r]));
    const out: PublicRsvpDto[] = [];
    for (const e of events) {
      const r = byEvent.get(e._id.toHexString());
      if (r) out.push(toPublicRsvpDto(r, e.slug));
    }
    return out;
  }

  // --- owner ---------------------------------------------------------------------------------------

  async list(
    userId: string,
    id: ObjectId,
    query: {
      eventId?: string | undefined;
      status?: string | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<{ items: RsvpListItem[]; nextCursor: string | null }> {
    const { celebration } = await this.access.require(userId, id);
    const rows = await this.repo.page(celebration._id, query.limit, {
      eventId: query.eventId ? new ObjectId(query.eventId) : undefined,
      status: query.status,
      cursor: query.cursor,
    });
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const guestIds = uniqueIds(page.map((r) => r.guestId));
    const guests = new Map(
      (await this.guests.findMany(guestIds, celebration._id)).map((g) => [g._id.toHexString(), g]),
    );
    // Names for "Possible duplicate of {name}"; a flag whose guest was deleted since is dropped.
    const dupIds = uniqueIds(
      [...guests.values()].flatMap((g) => (g.possibleDuplicateOf ? [g.possibleDuplicateOf] : [])),
    ).filter((d) => !guests.has(d.toHexString()));
    const dupGuests = await this.guests.findMany(dupIds, celebration._id);
    const names = new Map<string, string>();
    for (const g of [...guests.values(), ...dupGuests]) names.set(g._id.toHexString(), g.name);

    const items: RsvpListItem[] = [];
    for (const r of page) {
      const g = guests.get(r.guestId.toHexString());
      if (!g) continue; // deleted meanwhile (its answers go with it)
      const dupId = g.possibleDuplicateOf?.toHexString() ?? null;
      const dupName = dupId ? (names.get(dupId) ?? null) : null;
      items.push({
        rsvp: toRsvpDto(r),
        guest: {
          id: g._id.toHexString(),
          name: g.name,
          household: g.household ?? null,
          phone: g.phone ?? null,
          email: g.email ?? null,
          source: g.source,
          possibleDuplicateOf: dupName === null ? null : dupId,
          possibleDuplicateOfName: dupName,
        },
      });
    }
    const last = page.at(-1);
    return { items, nextCursor: hasMore && last ? encodeRsvpCursor(last) : null };
  }

  /**
   * Counts per event. invitedGuests: guests whose eventIds include the event ([] = all events);
   * invitedPeople: the sum of their partySizeMax; responded: answers for the event (= attending +
   * declined + maybe); attendingPeople: the sum of partySize over attending answers; noReply: invited
   * guests with no answer for the event.
   */
  async stats(userId: string, id: ObjectId): Promise<{ events: RsvpEventStatsDto[] }> {
    const { celebration } = await this.access.require(userId, id);
    const [events, guests, rsvps] = await Promise.all([
      this.celebrations.listEvents(celebration._id),
      this.guests.summaries(celebration._id),
      this.repo.allOf(celebration._id),
    ]);
    const answered = new Set(rsvps.map((r) => `${r.eventId.toHexString()}:${r.guestId.toHexString()}`));
    return {
      events: events.map((e) => {
        const eid = e._id.toHexString();
        const s: RsvpEventStatsDto = {
          eventId: eid,
          invitedGuests: 0,
          invitedPeople: 0,
          responded: 0,
          attending: 0,
          attendingPeople: 0,
          declined: 0,
          maybe: 0,
          noReply: 0,
        };
        for (const g of guests) {
          if (!isInvited(g, e._id)) continue;
          s.invitedGuests++;
          s.invitedPeople += g.partySizeMax;
          if (!answered.has(`${eid}:${g._id.toHexString()}`)) s.noReply++;
        }
        for (const r of rsvps) {
          if (!r.eventId.equals(e._id)) continue;
          s.responded++;
          if (r.status === 'attending') {
            s.attending++;
            s.attendingPeople += r.partySize;
          } else if (r.status === 'declined') s.declined++;
          else if (r.status === 'maybe') s.maybe++;
        }
        return s;
      }),
    };
  }

  /**
   * The couple records an answer they got another way (phone, in person): stored with via
   * 'personal'. Not bound by rsvpOpen or the deadline; still only the guest's events and up to their
   * partySizeMax.
   */
  async record(
    userId: string,
    id: ObjectId,
    guestId: ObjectId,
    eventId: ObjectId,
    input: OwnerRsvpInput,
  ): Promise<{ rsvp: RsvpDto }> {
    const { celebration } = await this.access.require(userId, id);
    const guest = await this.guests.find(guestId, celebration._id);
    if (!guest) throw errors.notFound('Guest');
    const event = await this.celebrations.findEvent(eventId, celebration._id);
    if (!event) throw errors.notFound('Event');
    if (!isInvited(guest, event._id)) {
      throw errors.validation('The guest is not invited to this event', [
        { path: '/eventId', message: 'not invited to this event' },
      ]);
    }
    const issue = partySizeIssue(input, guest.partySizeMax, '/partySize');
    if (issue) throw errors.validation('Check the number of guests', [issue]);
    const doc = await this.repo.upsert(
      { celebrationId: celebration._id, eventId: event._id, guestId: guest._id },
      toAnswer(input),
      'personal',
      this.ctx.now(),
    );
    return { rsvp: toRsvpDto(doc) };
  }

  async delete(userId: string, id: ObjectId, rsvpId: ObjectId): Promise<void> {
    const { celebration } = await this.access.require(userId, id);
    if (!(await this.repo.delete(rsvpId, celebration._id))) throw errors.notFound('RSVP');
  }

  /**
   * GET /celebrations/:id/rsvps/export.csv: one row per guest per event they are invited to (or have
   * answered), by guest name then event order; "No reply" where there is no answer.
   */
  async exportCsv(userId: string, id: ObjectId): Promise<{ filename: string; csv: string }> {
    const { celebration } = await this.access.require(userId, id);
    const [events, guestMap, rsvps] = await Promise.all([
      this.celebrations.listEvents(celebration._id),
      this.guests.byCelebration([celebration._id]),
      this.repo.allOf(celebration._id),
    ]);
    const guests = guestMap.get(celebration._id.toHexString()) ?? [];
    const names = new Map(guests.map((g) => [g._id.toHexString(), g.name]));
    const answers = new Map<string, RsvpDoc>(
      rsvps.map((r) => [`${r.eventId.toHexString()}:${r.guestId.toHexString()}`, r]),
    );
    const when = dateTimeFormatter(celebration.timeZone);
    const header = [
      'Guest',
      'Household',
      'Phone',
      'Email',
      'Added by',
      'Possible duplicate of',
      'Event',
      'Reply',
      'Guests',
      'Gift',
      'Message',
      'Dietary needs',
      'Replied via',
      'Replied at',
    ];
    const rows: (string | number | null)[][] = [];
    for (const g of guests) {
      const dup = g.possibleDuplicateOf ? (names.get(g.possibleDuplicateOf.toHexString()) ?? null) : null;
      for (const e of events) {
        const r = answers.get(`${e._id.toHexString()}:${g._id.toHexString()}`);
        if (!r && !isInvited(g, e._id)) continue;
        rows.push([
          g.name,
          g.household ?? null,
          g.phone ?? null,
          g.email ?? null,
          SOURCE_LABELS[g.source] ?? g.source,
          dup,
          e.title,
          r ? (STATUS_LABELS[r.status] ?? r.status) : 'No reply',
          r ? r.partySize : null,
          r ? (GIFT_LABELS[r.giftIntent] ?? r.giftIntent) : null,
          r?.message ?? null,
          r?.dietary ?? null,
          r ? (VIA_LABELS[r.via] ?? r.via) : null,
          r ? when(r.updatedAt) : null,
        ]);
      }
    }
    return { filename: `${celebration.slug}-rsvps.csv`, csv: toCsv(header, rows) };
  }

  // --- helpers -------------------------------------------------------------------------------------

  private async published(slug: string): Promise<CelebrationDoc> {
    const celebration = isValidSlug(slug) ? await this.celebrations.findBySlug(slug) : null;
    if (celebration?.status !== 'published') throw errors.notFound('Celebration');
    return celebration;
  }

  /** The same 404 rules as GET /public/i/:token (without recording an open). */
  private async personalGuest(token: string): Promise<{ guest: GuestDoc; celebration: CelebrationDoc }> {
    if (!INVITE_TOKEN_PATTERN.test(token)) throw errors.notFound('Invitation');
    const guest = await this.guests.findByTokenHash(sha256Hex(token));
    if (!guest) throw errors.notFound('Invitation');
    const celebration = await this.celebrations.findById(guest.celebrationId);
    if (celebration?.status !== 'published' || celebration.personalLinks !== true) {
      throw errors.notFound('Invitation');
    }
    return { guest, celebration };
  }

  private async createPublicGuest(
    celebration: CelebrationDoc,
    input: PublicRsvpInput,
    eventIds: ObjectId[],
    partySizeMax: number,
    now: Date,
  ): Promise<{ guest: GuestDoc; token: string }> {
    const existing = await this.guests.summaries(celebration._id);
    if (existing.length >= MAX_GUESTS_PER_CELEBRATION) {
      throw errors.limitReached('This invitation cannot take more replies');
    }
    const phone = blankToNull(input.phone);
    const email = blankToNull(input.email)?.toLowerCase() ?? null;
    const duplicateOf = indexGuests(existing).find({ name: input.name, phone, email });
    for (let attempt = 0; attempt < MAX_TOKEN_ATTEMPTS; attempt++) {
      const token = randomToken(RESPONSE_TOKEN_BYTES);
      const guest: GuestDoc = {
        _id: newId(),
        celebrationId: celebration._id,
        name: input.name,
        phone,
        email,
        household: null,
        partySizeMax,
        eventIds: uniqueIds(eventIds),
        openedAt: null,
        lastOpenedAt: null,
        openCount: 0,
        source: 'public_rsvp',
        notes: null,
        responseTokenHash: sha256Hex(token),
        ...(duplicateOf ? { possibleDuplicateOf: duplicateOf } : {}),
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await this.guests.insert(guest);
        return { guest, token };
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
      }
    }
    throw errors.conflict('Could not save the reply; try again');
  }

  /**
   * A public guest answering again: events they now answer join their eventIds (unless [] = all),
   * and partySizeMax grows to the largest party they reply with, so the couple's counts include them.
   */
  private async widenPublicGuest(guest: GuestDoc, eventIds: ObjectId[], largest: number, now: Date) {
    const known = new Set((guest.eventIds ?? []).map((e) => e.toHexString()));
    const addEvents = guest.eventIds.length > 0 && eventIds.some((e) => !known.has(e.toHexString()));
    const grow = largest > guest.partySizeMax;
    if (!addEvents && !grow) return;
    await this.ctx.db.guests.updateOne(
      { _id: guest._id },
      {
        ...(addEvents ? { $addToSet: { eventIds: { $each: eventIds } } } : {}),
        $max: { partySizeMax: largest },
        $set: { updatedAt: now },
        $inc: { version: 1 },
      },
    );
  }
}

// --- pure helpers ----------------------------------------------------------------------------------

function honeypotFilled(website: string | undefined): boolean {
  return typeof website === 'string' && website.trim() !== '';
}

function blankToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value.trim() === '' ? null : value.trim();
}

function toAnswer(input: Omit<RsvpAnswerInput, 'eventSlug'>): RsvpAnswer {
  const declined = input.status === 'declined';
  return {
    status: input.status,
    partySize: declined ? 0 : input.partySize,
    giftIntent: input.giftIntent ?? 'undecided',
    message: blankToNull(input.message),
    dietary: blankToNull(input.dietary),
  };
}

/** What a honeypot hit gets back: its own answers, shaped as if stored. */
function echo(responses: RsvpAnswerInput[], now: Date): PublicRsvpDto[] {
  return responses.map((r) => ({
    eventSlug: r.eventSlug,
    ...toAnswer(r),
    respondedAt: now.toISOString(),
    updatedAt: now.toISOString(),
  }));
}

function partySizeIssue(
  input: { status: string; partySize: number },
  max: number,
  path: string,
): Issue | null {
  if (input.status === 'declined') return null; // stored as 0
  if (input.partySize < 1) return { path, message: 'at least 1 unless declined' };
  if (input.partySize > max) return { path, message: `at most ${max}` };
  return null;
}

/**
 * Checks a submission against the site's events, all or nothing: each eventSlug must be an event
 * (and, on a personal link, one of the guest's), at most once; sizes within the cap (400 with every
 * issue). Then every event must take replies: rsvpOpen and before rsvpDeadline (409 rsvp_closed
 * naming the closed events). Nothing is stored unless all pass.
 */
function resolveAnswers(
  responses: RsvpAnswerInput[],
  events: CelebrationEventDoc[],
  opts: { allowed: Set<string> | null; maxPartySize: number; now: Date },
): ResolvedAnswer[] {
  const bySlug = new Map(events.map((e) => [e.slug, e]));
  const seen = new Set<string>();
  const issues: Issue[] = [];
  const resolved: ResolvedAnswer[] = [];
  responses.forEach((r, i) => {
    const event = bySlug.get(r.eventSlug);
    if (!event) {
      issues.push({ path: `/responses/${i}/eventSlug`, message: 'unknown event' });
      return;
    }
    if (opts.allowed && !opts.allowed.has(event._id.toHexString())) {
      issues.push({ path: `/responses/${i}/eventSlug`, message: 'not invited to this event' });
      return;
    }
    if (seen.has(r.eventSlug)) {
      issues.push({ path: `/responses/${i}/eventSlug`, message: 'each event at most once' });
      return;
    }
    seen.add(r.eventSlug);
    const sizeIssue = partySizeIssue(r, opts.maxPartySize, `/responses/${i}/partySize`);
    if (sizeIssue) issues.push(sizeIssue);
    resolved.push({ event, answer: toAnswer(r) });
  });
  if (issues.length > 0) throw errors.validation('Check the reply', issues);
  const closed = resolved.filter(({ event }) => !isOpen(event, opts.now)).map(({ event }) => event.slug);
  if (closed.length > 0) throw errors.rsvpClosed(closed);
  return resolved;
}

function isOpen(event: CelebrationEventDoc, now: Date): boolean {
  if (event.rsvpOpen !== true) return false;
  return !event.rsvpDeadline || now.getTime() < event.rsvpDeadline.getTime();
}

function isInvited(guest: Pick<GuestDoc, 'eventIds'>, eventId: ObjectId): boolean {
  const ids = guest.eventIds ?? [];
  return ids.length === 0 || ids.some((e) => e.equals(eventId));
}

/** The guest's events: all of them when eventIds is empty. */
function guestEvents(
  events: CelebrationEventDoc[],
  guest: Pick<GuestDoc, 'eventIds'>,
): CelebrationEventDoc[] {
  return events.filter((e) => isInvited(guest, e._id));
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

const STATUS_LABELS: Record<string, string> = {
  attending: 'Attending',
  declined: 'Can’t make it',
  maybe: 'Maybe',
};
const GIFT_LABELS: Record<string, string> = {
  undecided: 'Not sure',
  physical: 'A gift from the registry',
  money: 'A money gift',
  none: 'No',
};
const VIA_LABELS: Record<string, string> = { personal: 'Personal link', public: 'Public page' };
const SOURCE_LABELS: Record<string, string> = {
  manual: 'Added by you',
  import: 'Imported',
  public_rsvp: 'Replied on the public page',
};

/** "2026-12-08 15:30" in the celebration's time zone. */
function dateTimeFormatter(timeZone: string): (d: Date) => string {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    return (d) => d.toISOString();
  }
  return (d) => {
    const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  };
}
