import { KIND_PATTERN, kindPreset, LIMITS } from './events';
import { isoToZoned, zonedToIso } from './time';
import type { CelebrationEvent } from './types';
import { checkMapUrl } from './validation';

/** The event form's values: dates and times are wall-clock values in the celebration's time zone. */
export interface ScheduleRow {
  key: string;
  time: string;
  title: string;
  note: string;
}

export interface EventFormValues {
  kind: string;
  title: string;
  date: string;
  start: string;
  endDate: string;
  end: string;
  description: string;
  venueName: string;
  venueAddress: string;
  mapUrl: string;
  schedule: ScheduleRow[];
  dressCode: string;
  rsvpOpen: boolean;
  deadlineDate: string;
  deadlineTime: string;
}

/** What the API takes for POST and PATCH (minus expectedVersion). */
export interface EventPayload {
  kind: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  description: string | null;
  venue: { name: string | null; address: string | null; mapUrl: string | null };
  schedule: Array<{ time: string; title: string; note: string | null }>;
  dressCode: string | null;
  rsvpOpen: boolean;
  rsvpDeadline: string | null;
}

let rowCounter = 0;
/** A blank schedule row; only created by a click in the browser. */
export function newRow(partial: Partial<ScheduleRow> = {}): ScheduleRow {
  rowCounter += 1;
  return { key: `n${rowCounter}`, time: '', title: '', note: '', ...partial };
}

export function emptyValues(kind = 'wedding'): EventFormValues {
  return {
    kind,
    title: kindPreset(kind).title,
    date: '',
    start: '18:00',
    endDate: '',
    end: '',
    description: '',
    venueName: '',
    venueAddress: '',
    mapUrl: '',
    schedule: [],
    dressCode: '',
    rsvpOpen: false,
    deadlineDate: '',
    deadlineTime: '23:59',
  };
}

export function valuesFromEvent(event: CelebrationEvent, timeZone: string): EventFormValues {
  const start = isoToZoned(event.startsAt, timeZone);
  const end = event.endsAt ? isoToZoned(event.endsAt, timeZone) : null;
  const deadline = event.rsvpDeadline ? isoToZoned(event.rsvpDeadline, timeZone) : null;
  return {
    kind: event.kind,
    title: event.title,
    date: start?.date ?? '',
    start: start?.time ?? '',
    endDate: end?.date ?? '',
    end: end?.time ?? '',
    description: event.description ?? '',
    venueName: event.venue.name ?? '',
    venueAddress: event.venue.address ?? '',
    mapUrl: event.venue.mapUrl ?? '',
    // Deterministic keys (they become element ids, so server and browser renders must agree).
    schedule: event.schedule.map((s, i) => ({ key: `s${i}`, time: s.time, title: s.title, note: s.note ?? '' })),
    dressCode: event.dressCode ?? '',
    rsvpOpen: event.rsvpOpen,
    deadlineDate: deadline?.date ?? '',
    deadlineTime: deadline?.time ?? '23:59',
  };
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return next.toISOString().slice(0, 10);
}

const blankToNull = (s: string) => (s.trim() ? s.trim() : null);

export type PayloadResult = { ok: true; payload: EventPayload } | { ok: false; field: string; message: string };

/**
 * Turns the form into the API payload, converting wall-clock times in `timeZone` to ISO instants.
 * An end time without an end date is on the start date, or the next day when it is earlier than the start
 * (a Sangeet that runs past midnight).
 */
export function payloadFromValues(v: EventFormValues, timeZone: string): PayloadResult {
  if (!KIND_PATTERN.test(v.kind)) return { ok: false, field: 'kind', message: 'Choose what kind of event this is.' };
  const title = v.title.trim();
  if (!title) return { ok: false, field: 'title', message: 'Give the event a name.' };
  if (title.length > LIMITS.title) return { ok: false, field: 'title', message: 'Use a shorter name (120 characters at most).' };
  if (!v.date) return { ok: false, field: 'date', message: 'Choose the date.' };
  if (!v.start) return { ok: false, field: 'start', message: 'Choose the start time.' };
  const startsAt = zonedToIso(v.date, v.start, timeZone);
  if (!startsAt) return { ok: false, field: 'date', message: 'That date or time isn’t valid.' };

  let endsAt: string | null = null;
  if (v.end) {
    let endDate = v.endDate || v.date;
    if (!v.endDate && v.end <= v.start) endDate = addDays(v.date, 1);
    endsAt = zonedToIso(endDate, v.end, timeZone);
    if (!endsAt) return { ok: false, field: 'end', message: 'That end time isn’t valid.' };
    if (Date.parse(endsAt) < Date.parse(startsAt)) {
      return { ok: false, field: 'end', message: 'The event can’t end before it starts.' };
    }
  } else if (v.endDate) {
    return { ok: false, field: 'end', message: 'Add an end time, or clear the end date.' };
  }

  const mapProblem = checkMapUrl(v.mapUrl);
  if (mapProblem) return { ok: false, field: 'mapUrl', message: mapProblem };

  const schedule: EventPayload['schedule'] = [];
  for (const row of v.schedule) {
    const hasContent = row.time || row.title.trim() || row.note.trim();
    if (!hasContent) continue;
    if (!row.time) return { ok: false, field: `schedule-${row.key}`, message: 'Each schedule item needs a time.' };
    if (!row.title.trim()) return { ok: false, field: `schedule-${row.key}`, message: 'Each schedule item needs a title.' };
    schedule.push({ time: row.time, title: row.title.trim(), note: blankToNull(row.note) });
  }
  if (schedule.length > LIMITS.scheduleRows) {
    return { ok: false, field: 'schedule', message: `A schedule can have up to ${LIMITS.scheduleRows} items.` };
  }
  // Kept in the couple's order: a schedule can run past midnight (23:00, then 00:30).

  let rsvpDeadline: string | null = null;
  if (v.deadlineDate) {
    rsvpDeadline = zonedToIso(v.deadlineDate, v.deadlineTime || '23:59', timeZone);
    if (!rsvpDeadline) return { ok: false, field: 'deadline', message: 'That RSVP deadline isn’t valid.' };
  }

  return {
    ok: true,
    payload: {
      kind: v.kind,
      title,
      startsAt,
      endsAt,
      description: blankToNull(v.description),
      venue: { name: blankToNull(v.venueName), address: blankToNull(v.venueAddress), mapUrl: blankToNull(v.mapUrl) },
      schedule,
      dressCode: blankToNull(v.dressCode),
      rsvpOpen: v.rsvpOpen,
      rsvpDeadline,
    },
  };
}
