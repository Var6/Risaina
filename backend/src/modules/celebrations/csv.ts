/**
 * CSV for spreadsheets (RFC 4180): CRLF line ends, a field in double quotes when it holds a comma, a
 * quote, CR or LF, and quotes inside doubled. The file starts with a UTF-8 BOM so Excel reads Hindi
 * and other non-Latin names correctly.
 *
 * Formula-injection guard: a cell that starts with = + - @, a tab or a CR is prefixed with ' so a
 * spreadsheet shows it as text instead of running it (OWASP "CSV injection").
 */

export const UTF8_BOM = '﻿';

const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return NEEDS_QUOTES.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(','));
  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}
