import { friendlyError, WAKING_UP } from './errors';
import { GUEST_LIMITS } from './guests';
import type { ApiErrorBody, GuestImportResult, GuestImportRow } from './types';

/**
 * Importing a guest list from a spreadsheet (stage 5). The file is read in the browser (CSV by lib/csv.ts,
 * .xlsx by read-excel-file loaded on demand); these pure helpers map its columns, shape the rows for
 * POST /celebrations/:id/guests/import and explain the results.
 */

export const IMPORT_LIMITS = {
  bytes: 2 * 1024 * 1024,
  rows: 2000,
  /** Rows per API call (the API takes at most 500). */
  chunk: 500,
} as const;

export const IMPORT_FIELDS = ['name', 'phone', 'email', 'household', 'partySizeMax', 'events', 'notes'] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  name: 'Name',
  phone: 'Phone',
  email: 'Email',
  household: 'Household',
  partySizeMax: 'Party size',
  events: 'Events',
  notes: 'Notes',
};

export const IMPORT_FIELD_HINTS: Record<ImportField, string> = {
  name: 'Needed for every guest.',
  phone: 'Used to spot duplicates and for WhatsApp.',
  email: 'Used to spot duplicates.',
  household: 'A family name, like “The Sharma family”.',
  partySizeMax: 'How many people the invitation is for (1–20). Empty means 1.',
  events: 'Event names separated by commas. Empty means every event.',
  notes: 'Only you and your partner see these.',
};

/**
 * Header words people use, in English, Hindi and Hinglish. Compared after normalising (lower case, no
 * punctuation, single spaces), first as the whole header, then as a word inside it.
 */
export const HEADER_SYNONYMS: Record<ImportField, string[]> = {
  name: ['name', 'full name', 'guest', 'guest name', 'guests name', 'naam', 'mehmaan', 'mehman', 'नाम', 'मेहमान', 'अतिथि'],
  phone: [
    'phone',
    'phone number',
    'phone no',
    'mobile',
    'mobile number',
    'mobile no',
    'mob',
    'cell',
    'contact',
    'contact number',
    'whatsapp',
    'whatsapp number',
    'फ़ोन',
    'फोन',
    'मोबाइल',
    'नंबर',
  ],
  email: ['email', 'e mail', 'email address', 'mail', 'ईमेल'],
  household: ['household', 'family', 'family name', 'parivar', 'pariwar', 'group', 'ghar', 'परिवार', 'घर'],
  partySizeMax: [
    'party size',
    'party',
    'guests',
    'number of guests',
    'no of guests',
    'guest count',
    'count',
    'people',
    'persons',
    'pax',
    'members',
    'size',
    'kitne log',
    'log',
    'संख्या',
    'सदस्य',
    'लोग',
  ],
  events: ['events', 'event', 'functions', 'function', 'ceremonies', 'ceremony', 'invited to', 'karyakram', 'कार्यक्रम', 'समारोह'],
  notes: ['notes', 'note', 'remarks', 'remark', 'comments', 'comment', 'tippani', 'टिप्पणी', 'नोट'],
};

/** Lower case, letters and digits only (any script), single spaces. */
export function normalizeHeader(header: string): string {
  return header
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

export type ColumnMapping = Record<ImportField, number | null>;

export function emptyMapping(): ColumnMapping {
  return { name: null, phone: null, email: null, household: null, partySizeMax: null, events: null, notes: null };
}

/**
 * Guesses which column holds what. Whole-header matches win over word matches, each column is used once,
 * and fields are matched in the order of IMPORT_FIELDS (so "Guest name" is the name, not the party size).
 */
export function guessMapping(headers: string[]): ColumnMapping {
  const mapping = emptyMapping();
  const normal = headers.map(normalizeHeader);
  const used = new Set<number>();
  const assign = (field: ImportField, index: number) => {
    mapping[field] = index;
    used.add(index);
  };
  // 1. The whole header is a known word.
  for (const field of IMPORT_FIELDS) {
    const index = normal.findIndex((h, i) => !used.has(i) && h !== '' && HEADER_SYNONYMS[field].includes(h));
    if (index >= 0) assign(field, index);
  }
  // 2. A known word inside a longer header ("Guest's mobile no.").
  for (const field of IMPORT_FIELDS) {
    if (mapping[field] !== null) continue;
    const index = normal.findIndex((h, i) => {
      if (used.has(i) || h === '') return false;
      const padded = ` ${h} `;
      return HEADER_SYNONYMS[field].some((word) => word.length > 2 && padded.includes(` ${word} `));
    });
    if (index >= 0) assign(field, index);
  }
  return mapping;
}

/** True when the first row looks like headers (it maps a name column, or has no digits at all). */
export function looksLikeHeader(row: string[]): boolean {
  const mapping = guessMapping(row);
  if (mapping.name !== null) return true;
  return row.some((c) => c.trim()) && !row.some((c) => /\d/.test(c));
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface PreparedRow {
  /** The row number people see in their spreadsheet (1 = the first line, usually the headers). */
  sheetRow: number;
  row: GuestImportRow;
}

export interface LocalProblem {
  sheetRow: number;
  name: string;
  reason: string;
}

/** "Haldi, Wedding" → ["Haldi", "Wedding"]; "All" or empty → none (all events). */
export function splitEvents(cell: string): string[] {
  const parts = cell
    .split(/[,;|/\n]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 1 && /^(all|all events|sab|sabhi|सभी|सब)$/i.test(parts[0])) return [];
  return [...new Set(parts)].slice(0, 30);
}

/**
 * Shapes the data rows for the API and catches what it would refuse, so one bad cell never stops a batch.
 * Empty lines are dropped silently; rows with a problem are listed with the reason.
 */
export function prepareRows(
  dataRows: string[][],
  mapping: ColumnMapping,
  firstSheetRow: number,
): { rows: PreparedRow[]; problems: LocalProblem[] } {
  const rows: PreparedRow[] = [];
  const problems: LocalProblem[] = [];
  const cell = (r: string[], field: ImportField) => {
    const index = mapping[field];
    return index === null ? '' : (r[index] ?? '').trim();
  };

  dataRows.forEach((r, i) => {
    const sheetRow = firstSheetRow + i;
    if (r.every((c) => !c.trim())) return;
    const name = cell(r, 'name').replace(/\s+/g, ' ');
    const phone = cell(r, 'phone');
    const email = cell(r, 'email').toLowerCase();
    const household = cell(r, 'household');
    const party = cell(r, 'partySizeMax');
    const events = cell(r, 'events');
    const notes = cell(r, 'notes');
    const problem = (reason: string) => problems.push({ sheetRow, name: name || '(no name)', reason });

    if (!name) return problem('No name');
    if (name.length > GUEST_LIMITS.name) return problem(`Name longer than ${GUEST_LIMITS.name} characters`);
    if (phone.length > GUEST_LIMITS.phone) return problem(`Phone longer than ${GUEST_LIMITS.phone} characters`);
    if (email && (email.length > GUEST_LIMITS.email || !EMAIL_RE.test(email))) return problem('Email doesn’t look right');
    if (household.length > GUEST_LIMITS.household) return problem(`Household longer than ${GUEST_LIMITS.household} characters`);
    if (notes.length > GUEST_LIMITS.notes) return problem(`Notes longer than ${GUEST_LIMITS.notes} characters`);
    let partySizeMax: number | undefined;
    if (party) {
      const n = Number(party.replace(/[^\d.]/g, ''));
      if (!Number.isInteger(n) || n < 1 || n > GUEST_LIMITS.partySizeMax) {
        return problem(`Party size should be a whole number from 1 to ${GUEST_LIMITS.partySizeMax}`);
      }
      partySizeMax = n;
    }

    const row: GuestImportRow = { name };
    if (phone) row.phone = phone;
    if (email) row.email = email;
    if (household) row.household = household;
    if (partySizeMax !== undefined) row.partySizeMax = partySizeMax;
    const eventList = splitEvents(events);
    if (eventList.length > 0) row.events = eventList;
    if (notes) row.notes = notes;
    rows.push({ sheetRow, row });
  });
  return { rows, problems };
}

/** Splits into API-sized batches. */
export function chunk<T>(items: T[], size: number = IMPORT_LIMITS.chunk): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** What the person sees about a file before anything is read (null = fine). */
export function fileProblem(file: { name: string; size: number }): string | null {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xls')) return 'This is an old Excel file (.xls). In Excel, choose File → Save As → Excel Workbook (.xlsx) or CSV, then try again.';
  if (!name.endsWith('.csv') && !name.endsWith('.xlsx') && !name.endsWith('.txt')) {
    return 'Please choose a .csv or .xlsx file. From Google Sheets: File → Download → CSV or Microsoft Excel.';
  }
  if (file.size === 0) return 'That file is empty.';
  if (file.size > IMPORT_LIMITS.bytes) return 'That file is larger than 2 MB. Remove extra sheets or columns, or split the list into two files.';
  return null;
}

/** Checks the rows read from a file (null = fine). `rows` includes the header row if there is one. */
export function rowsProblem(rows: string[][], hasHeader: boolean): string | null {
  const data = rows.length - (hasHeader ? 1 : 0);
  if (data <= 0) return 'We couldn’t find any guests in that file.';
  if (data > IMPORT_LIMITS.rows) {
    return `That file has ${data.toLocaleString('en-IN')} rows. You can import up to ${IMPORT_LIMITS.rows.toLocaleString('en-IN')} at a time: split it into smaller files.`;
  }
  return null;
}

/** Combines the results of several batches. `rowOffset[i]` maps the batch's row index to the sheet row. */
export interface ImportSummary {
  created: number;
  skipped: Array<{ sheetRow: number; name: string; reason: string }>;
  /** `ofSheetRow` when it repeats an earlier row of the file rather than an existing guest. */
  duplicates: Array<{ sheetRow: number; name: string; guestId: string | null; ofSheetRow: number | null }>;
}

export function emptySummary(): ImportSummary {
  return { created: 0, skipped: [], duplicates: [] };
}

/** Adds one batch's result. The API's `row` is the 0-based index into the batch it was sent. */
export function addBatchResult(summary: ImportSummary, batch: PreparedRow[], result: GuestImportResult): ImportSummary {
  const at = (row: number) => batch[row];
  return {
    created: summary.created + result.created,
    skipped: [
      ...summary.skipped,
      ...result.skipped.map((s) => ({ sheetRow: at(s.row)?.sheetRow ?? s.row, name: at(s.row)?.row.name ?? '', reason: reasonText(s.reason) })),
    ],
    duplicates: [
      ...summary.duplicates,
      ...result.duplicates.map((d) => ({
        sheetRow: at(d.row)?.sheetRow ?? d.row,
        name: at(d.row)?.row.name ?? '',
        guestId: d.guestId ?? null,
        ofSheetRow: typeof d.duplicateOfRow === 'number' ? (at(d.duplicateOfRow)?.sheetRow ?? null) : null,
      })),
    ],
  };
}

/**
 * A skip reason for people. The API already writes plain English ("Unknown event: Sangeet"); a few code-like
 * values are mapped too, and anything else is shown with underscores spaced and a capital letter.
 */
export function reasonText(reason: string): string {
  const known: Record<string, string> = {
    duplicate: 'Already on your list',
    duplicate_in_file: 'Listed twice in this file',
    no_name: 'No name',
    name_required: 'No name',
    invalid_email: 'Email doesn’t look right',
    invalid_phone: 'Phone doesn’t look right',
    unknown_event: 'An event in this row isn’t one of yours',
    unknown_events: 'An event in this row isn’t one of yours',
    limit_reached: `Over the ${GUEST_LIMITS.perCelebration.toLocaleString('en-IN')}-guest limit`,
    party_size: `Party size should be 1 to ${GUEST_LIMITS.partySizeMax}`,
  };
  if (known[reason]) return known[reason];
  const text = reason.replace(/_/g, ' ').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : 'Skipped';
}

/** A sentence from an API error while importing. */
export function importErrorMessage(error: Pick<ApiErrorBody, 'code' | 'details'>, status: number): string {
  switch (error.code) {
    case 'network_unavailable':
      return WAKING_UP;
    case 'limit_reached':
      return `A guest list can have up to ${GUEST_LIMITS.perCelebration.toLocaleString('en-IN')} guests. Remove some rows and try again.`;
    case 'rate_limited':
      return 'That was a lot of changes at once. Please wait a minute and try again.';
    case 'not_found':
      return 'We couldn’t find this celebration. It may have been deleted.';
    case 'validation_failed':
      return 'Some rows have details we can’t take. Check the columns you picked, then try again.';
    default:
      return friendlyError(error, status);
  }
}
