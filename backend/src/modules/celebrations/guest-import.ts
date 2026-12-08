import type { ObjectId } from 'mongodb';
import { z } from 'zod';
import type { AppContext } from '../../app-context.js';
import type { CelebrationEventDoc, GuestDoc } from '../../db/types.js';
import { newId } from '../../lib/ids.js';
import { CelebrationAccess } from './access.js';
import { indexGuests, PersonIndex } from './guest-match.js';
import { GuestRepo } from './guest-repo.js';
import { MAX_GUESTS_PER_CELEBRATION, MAX_PARTY_SIZE } from './guest-schemas.js';
import { CelebrationRepo } from './repo.js';
import type { ImportResult } from './rsvp-schemas.js';

/** Spreadsheet cells: numbers (a phone typed as a number in Excel) become text; blank becomes absent. */
const asText = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : v);

const OptionalCell = (label: string, max: number) =>
  z.preprocess(
    asText,
    z
      .string(`${label} must be text`)
      .trim()
      .max(max, `${label} is longer than ${max} characters`)
      .nullable()
      .optional(),
  );

/** One import row, checked on its own so one bad row never sinks the rest. Unknown columns are ignored. */
const ImportRow = z.object({
  name: z.preprocess(
    asText,
    z
      .string('Name is missing')
      .trim()
      .min(1, 'Name is missing')
      .max(120, 'Name is longer than 120 characters'),
  ),
  phone: OptionalCell('Phone', 30),
  email: z.preprocess(
    asText,
    z
      .string('Email must be text')
      .trim()
      .max(254, 'Email is longer than 254 characters')
      .refine((s) => s === '' || z.email().safeParse(s).success, 'Email is not a valid address')
      .nullable()
      .optional(),
  ),
  household: OptionalCell('Household', 120),
  partySizeMax: z.preprocess((v) => {
    if (typeof v === 'string') return v.trim() === '' ? undefined : Number(v.trim());
    return v;
  }, z
    .number(`Party size must be a whole number from 1 to ${MAX_PARTY_SIZE}`)
    .int(`Party size must be a whole number from 1 to ${MAX_PARTY_SIZE}`)
    .min(1, `Party size must be a whole number from 1 to ${MAX_PARTY_SIZE}`)
    .max(MAX_PARTY_SIZE, `Party size must be a whole number from 1 to ${MAX_PARTY_SIZE}`)
    .nullable()
    .optional()),
  events: z.preprocess(
    (v) => (typeof v === 'string' ? v.split(/[,;]/) : v),
    z
      .array(z.preprocess(asText, z.string('Events must be names or addresses of events').max(200)))
      .max(100, 'Too many events')
      .nullable()
      .optional(),
  ),
  notes: OptionalCell('Notes', 1000),
});

function blankToNull(v: string | null | undefined): string | null {
  return v === undefined || v === null || v.trim() === '' ? null : v.trim();
}

/**
 * POST /celebrations/:id/guests/import (stage 5): guest rows parsed from a spreadsheet in the
 * browser. Each row is checked on its own. Skipped with a reason: invalid rows, unknown events, and
 * rows beyond the 2,000-guest cap. Reported and skipped: duplicates (same normalised name plus phone
 * or email) of an existing guest or of an earlier row. A dry run reports exactly what a real run
 * would do and writes nothing.
 */
export class GuestImportService {
  private readonly guests: GuestRepo;
  private readonly celebrations: CelebrationRepo;
  private readonly access: CelebrationAccess;

  constructor(private readonly ctx: AppContext) {
    this.guests = new GuestRepo(ctx.db);
    this.celebrations = new CelebrationRepo(ctx.db);
    this.access = new CelebrationAccess(ctx.db);
  }

  async import(
    userId: string,
    id: ObjectId,
    body: { rows: Record<string, unknown>[]; dryRun: boolean },
  ): Promise<ImportResult> {
    const { celebration, scope } = await this.access.require(userId, id);
    const [events, existing] = await Promise.all([
      this.celebrations.listEvents(celebration._id),
      this.guests.summaries(celebration._id),
    ]);
    const findEvent = eventFinder(events);
    const existingIndex = indexGuests(existing);
    const batchIndex = new PersonIndex<number>();
    const room = Math.max(0, MAX_GUESTS_PER_CELEBRATION - existing.length);
    const now = this.ctx.now();

    const result: ImportResult = { dryRun: body.dryRun, created: 0, skipped: [], duplicates: [] };
    const toInsert: GuestDoc[] = [];
    body.rows.forEach((raw, row) => {
      const parsed = ImportRow.safeParse(raw);
      if (!parsed.success) {
        result.skipped.push({ row, reason: parsed.error.issues[0]?.message ?? 'Row is not valid' });
        return;
      }
      const r = parsed.data;
      const eventIds: ObjectId[] = [];
      const unknown: string[] = [];
      for (const name of r.events ?? []) {
        if (name.trim() === '') continue;
        const event = findEvent(name);
        if (!event) unknown.push(name.trim());
        else if (!eventIds.some((e) => e.equals(event._id))) eventIds.push(event._id);
      }
      if (unknown.length > 0) {
        result.skipped.push({ row, reason: `Unknown event: ${unknown.join(', ')}` });
        return;
      }
      const person = {
        name: r.name,
        phone: blankToNull(r.phone),
        email: blankToNull(r.email)?.toLowerCase(),
      };
      const existingId = existingIndex.find(person);
      if (existingId) {
        result.duplicates.push({ row, guestId: existingId.toHexString(), duplicateOfRow: null });
        return;
      }
      const earlier = batchIndex.find(person);
      if (earlier !== undefined) {
        result.duplicates.push({ row, guestId: null, duplicateOfRow: earlier });
        return;
      }
      if (toInsert.length >= room) {
        result.skipped.push({
          row,
          reason: `Over the limit of ${MAX_GUESTS_PER_CELEBRATION.toLocaleString('en-US')} guests`,
        });
        return;
      }
      batchIndex.add(person, row);
      toInsert.push({
        _id: newId(),
        celebrationId: celebration._id,
        name: r.name,
        phone: person.phone,
        email: person.email ?? null,
        household: blankToNull(r.household),
        partySizeMax: r.partySizeMax ?? 1,
        eventIds,
        openedAt: null,
        lastOpenedAt: null,
        openCount: 0,
        source: 'import',
        notes: blankToNull(r.notes),
        version: 1,
        updatedBy: scope.me,
        createdAt: now,
        updatedAt: now,
      });
    });
    result.created = toInsert.length;
    if (!body.dryRun) await this.guests.insertMany(toInsert);
    return result;
  }
}

/** An event by slug or title, ignoring case and outer spaces; a slug wins over another event's title. */
function eventFinder(events: CelebrationEventDoc[]): (name: string) => CelebrationEventDoc | undefined {
  const bySlug = new Map<string, CelebrationEventDoc>();
  const byTitle = new Map<string, CelebrationEventDoc>();
  for (const e of events) {
    bySlug.set(e.slug.toLowerCase(), e);
    const t = e.title.trim().toLowerCase();
    if (!byTitle.has(t)) byTitle.set(t, e);
  }
  return (name) => {
    const k = name.trim().toLowerCase();
    return bySlug.get(k) ?? byTitle.get(k);
  };
}
