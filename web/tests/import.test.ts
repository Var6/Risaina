import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseCsv } from '@/lib/csv';
import {
  addBatchResult,
  chunk,
  emptySummary,
  fileProblem,
  guessMapping,
  importErrorMessage,
  looksLikeHeader,
  normalizeHeader,
  prepareRows,
  reasonText,
  rowsProblem,
  splitEvents,
} from '@/lib/guest-import';

describe('CSV parser', () => {
  it('reads plain rows', () => {
    expect(parseCsv('Name,Phone\nRohan,98765\nMeera,12345\n')).toEqual([
      ['Name', 'Phone'],
      ['Rohan', '98765'],
      ['Meera', '12345'],
    ]);
  });

  it('handles quotes, doubled quotes and commas inside quotes', () => {
    expect(parseCsv('"Sharma, Raj","He said ""hi""",plain')).toEqual([['Sharma, Raj', 'He said "hi"', 'plain']]);
    expect(parseCsv('a,"",c')).toEqual([['a', '', 'c']]);
  });

  it('keeps line breaks inside quoted fields', () => {
    expect(parseCsv('Name,Notes\r\n"Rohan","Line one\r\nLine two"\r\nMeera,x')).toEqual([
      ['Name', 'Notes'],
      ['Rohan', 'Line one\r\nLine two'],
      ['Meera', 'x'],
    ]);
  });

  it('strips a byte order mark and reads CRLF, LF and CR line ends', () => {
    expect(parseCsv('﻿Name,Phone\r\nरोहन,1\r\n')).toEqual([
      ['Name', 'Phone'],
      ['रोहन', '1'],
    ]);
    expect(parseCsv('a,b\rc,d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(parseCsv('a,b\nc,d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('skips blank lines, keeps empty fields and a last line without a newline', () => {
    expect(parseCsv('a,b\n\n,\nc,')).toEqual([
      ['a', 'b'],
      ['', ''],
      ['c', ''],
    ]);
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('"only"')).toEqual([['only']]);
  });

  it('detects semicolons and tabs (Excel in some locales), ignoring ones inside quotes', () => {
    expect(detectDelimiter('Name;Phone;Email\nA;B;C')).toBe(';');
    expect(detectDelimiter('Name\tPhone\nA\tB')).toBe('\t');
    expect(detectDelimiter('"a;b;c",d\n')).toBe(',');
    expect(parseCsv('Name;Phone\nRohan;"98,765"')).toEqual([
      ['Name', 'Phone'],
      ['Rohan', '98,765'],
    ]);
  });

  it('stops at maxRows', () => {
    expect(parseCsv('a\nb\nc\nd', { maxRows: 2 })).toEqual([['a'], ['b']]);
  });

  it('keeps an unclosed quote to the end, like spreadsheet apps', () => {
    expect(parseCsv('a,"b\nc')).toEqual([['a', 'b\nc']]);
  });
});

describe('column auto-mapping', () => {
  it('maps the template headers exactly', () => {
    const template = readFileSync(new URL('../public/guest-list-template.csv', import.meta.url), 'utf8');
    const [headers] = parseCsv(template);
    expect(guessMapping(headers)).toEqual({ name: 0, phone: 1, email: 2, household: 3, partySizeMax: 4, events: 5, notes: 6 });
  });

  it('understands common English, Hinglish and Hindi headers', () => {
    expect(guessMapping(['Guest Name', 'Mobile No.', 'E-mail', 'Family', 'No. of guests', 'Functions', 'Remarks'])).toEqual({
      name: 0,
      phone: 1,
      email: 2,
      household: 3,
      partySizeMax: 4,
      events: 5,
      notes: 6,
    });
    expect(guessMapping(['नाम', 'मोबाइल', 'परिवार', 'संख्या', 'कार्यक्रम'])).toMatchObject({
      name: 0,
      phone: 1,
      household: 2,
      partySizeMax: 3,
      events: 4,
      email: null,
    });
    expect(guessMapping(['Naam', 'WhatsApp', 'Parivar', 'Kitne log'])).toMatchObject({ name: 0, phone: 1, household: 2, partySizeMax: 3 });
  });

  it('finds a known word inside a longer header, and uses each column once', () => {
    const mapping = guessMapping(["Guest's full name", 'Contact (WhatsApp)', 'Family name', 'Guests']);
    expect(mapping).toMatchObject({ name: 0, phone: 1, household: 2, partySizeMax: 3 });
    expect(new Set(Object.values(mapping).filter((v) => v !== null)).size).toBe(4);
    expect(guessMapping(['Name', 'Name'])).toMatchObject({ name: 0 });
  });

  it('leaves unknown columns unmapped', () => {
    expect(guessMapping(['Table', 'Side'])).toEqual({
      name: null,
      phone: null,
      email: null,
      household: null,
      partySizeMax: null,
      events: null,
      notes: null,
    });
  });

  it('normalises headers and tells headers from data', () => {
    expect(normalizeHeader('  E-Mail  Address: ')).toBe('e mail address');
    expect(normalizeHeader('मेहमान का नाम')).toBe('मेहमान का नाम');
    expect(looksLikeHeader(['Name', 'Phone'])).toBe(true);
    expect(looksLikeHeader(['Rohan', '9876543210'])).toBe(false);
  });
});

describe('preparing rows', () => {
  const mapping = guessMapping(['Name', 'Phone', 'Email', 'Household', 'Party size', 'Events', 'Notes']);

  it('shapes rows for the API and reports problems with their sheet row', () => {
    const { rows, problems } = prepareRows(
      [
        ['  Rohan   Mehta ', '+91 98765 43210', 'Rohan@Example.com', 'The Mehtas', '3', 'Haldi, Wedding', ''],
        ['', '', '', '', '', '', ''],
        ['', '123', '', '', '', '', ''],
        ['Meera', '', 'not-an-email', '', '', '', ''],
        ['Kabir', '', '', '', '25', '', ''],
        ['Anu', '', '', '', '', 'All', 'Vegetarian'],
      ],
      mapping,
      2,
    );
    expect(rows).toEqual([
      {
        sheetRow: 2,
        row: { name: 'Rohan Mehta', phone: '+91 98765 43210', email: 'rohan@example.com', household: 'The Mehtas', partySizeMax: 3, events: ['Haldi', 'Wedding'] },
      },
      { sheetRow: 7, row: { name: 'Anu', notes: 'Vegetarian' } },
    ]);
    expect(problems.map((p) => [p.sheetRow, p.reason])).toEqual([
      [4, 'No name'],
      [5, 'Email doesn’t look right'],
      [6, 'Party size should be a whole number from 1 to 20'],
    ]);
  });

  it('splits event lists and treats "All" as every event', () => {
    expect(splitEvents('Haldi; Sangeet | Wedding')).toEqual(['Haldi', 'Sangeet', 'Wedding']);
    expect(splitEvents('All')).toEqual([]);
    expect(splitEvents('सभी')).toEqual([]);
    expect(splitEvents('')).toEqual([]);
  });

  it('batches by 500', () => {
    const batches = chunk(Array.from({ length: 1201 }, (_, i) => i));
    expect(batches.map((b) => b.length)).toEqual([500, 500, 201]);
  });

  it('checks file size, type and row count', () => {
    expect(fileProblem({ name: 'guests.csv', size: 100 })).toBeNull();
    expect(fileProblem({ name: 'Guests.XLSX', size: 100 })).toBeNull();
    expect(fileProblem({ name: 'guests.xls', size: 100 })).toMatch(/old Excel file/);
    expect(fileProblem({ name: 'guests.pdf', size: 100 })).toMatch(/\.csv or \.xlsx/);
    expect(fileProblem({ name: 'guests.csv', size: 0 })).toMatch(/empty/);
    expect(fileProblem({ name: 'guests.csv', size: 2 * 1024 * 1024 + 1 })).toMatch(/larger than 2 MB/);
    const rows = (n: number) => Array.from({ length: n }, () => ['x']);
    expect(rowsProblem(rows(2001), true)).toBeNull();
    expect(rowsProblem(rows(2002), true)).toMatch(/2,001 rows/);
    expect(rowsProblem(rows(1), true)).toMatch(/couldn’t find any guests/);
  });
});

describe('import results', () => {
  const batch = [
    { sheetRow: 2, row: { name: 'Rohan' } },
    { sheetRow: 3, row: { name: 'Meera' } },
    { sheetRow: 5, row: { name: 'Kabir' } },
  ];

  it('maps the API rows (counted from 0) back to sheet rows', () => {
    const summary = addBatchResult(emptySummary(), batch, {
      created: 1,
      skipped: [{ row: 0, reason: 'unknown_event' }],
      duplicates: [{ row: 2, guestId: 'g1' }],
    });
    expect(summary.created).toBe(1);
    expect(summary.skipped).toEqual([{ sheetRow: 2, name: 'Rohan', reason: 'An event in this row isn’t one of yours' }]);
    expect(summary.duplicates).toEqual([{ sheetRow: 5, name: 'Kabir', guestId: 'g1' }]);
  });

  it('copes with rows counted from 1', () => {
    const summary = addBatchResult(emptySummary(), batch, { created: 2, skipped: [], duplicates: [{ row: 3, guestId: 'g1' }] });
    expect(summary.duplicates[0]).toMatchObject({ sheetRow: 5, name: 'Kabir' });
  });

  it('adds batches up', () => {
    const one = addBatchResult(emptySummary(), batch, { created: 3, skipped: [], duplicates: [] });
    expect(addBatchResult(one, batch, { created: 2, skipped: [], duplicates: [] }).created).toBe(5);
  });

  it('explains reasons and errors plainly', () => {
    expect(reasonText('duplicate')).toBe('Already on your list');
    expect(reasonText('some_new_reason')).toBe('Some new reason');
    expect(importErrorMessage({ code: 'limit_reached' }, 409)).toMatch(/2,000 guests/);
    expect(importErrorMessage({ code: 'network_unavailable' }, 0)).toMatch(/waking up/);
  });
});
