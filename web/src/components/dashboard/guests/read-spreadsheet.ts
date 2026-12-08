import { parseCsv } from '@/lib/csv';
import { IMPORT_LIMITS } from '@/lib/guest-import';

/**
 * Reads a guest list file in the browser: CSV with the small parser in lib/csv.ts, .xlsx with read-excel-file,
 * which is downloaded only when someone picks an .xlsx file. Returns rows of text (the first sheet for .xlsx).
 */
export async function readSpreadsheet(file: File): Promise<string[][]> {
  // One more row than allowed, so "too many rows" can be told apart from "exactly the limit".
  const maxRows = IMPORT_LIMITS.rows + 2;
  if (file.name.toLowerCase().endsWith('.xlsx')) {
    const { readSheet } = await import('read-excel-file/browser');
    // Numbers stay as typed (a phone number is not arithmetic).
    const sheet = await readSheet<string>(file, { parseNumber: (s: string) => s, trim: true });
    return sheet.slice(0, maxRows).map((row) => row.map(cellText));
  }
  return parseCsv(await file.text(), { maxRows });
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  return String(value).trim();
}
