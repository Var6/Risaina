/**
 * A small CSV reader for guest lists (RFC 4180): quoted fields with "" for a quote, commas and line breaks
 * inside quotes, CRLF, LF or CR line ends, and a leading byte order mark (Excel's "CSV UTF-8"). The delimiter
 * is a comma unless the first line clearly uses semicolons or tabs (Excel in many European locales).
 * Runs in the browser; nothing is uploaded.
 */

export type Delimiter = ',' | ';' | '\t';

/** The delimiter the header line uses most, outside quotes. */
export function detectDelimiter(text: string): Delimiter {
  const counts: Record<Delimiter, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) break;
    else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) counts[ch] += 1;
  }
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  return ',';
}

export interface CsvOptions {
  delimiter?: Delimiter;
  /** Stop after this many rows (the rest is not read). */
  maxRows?: number;
}

/**
 * Rows of fields, as strings. Blank lines are skipped. A quote inside an unquoted field is kept as typed, and
 * an unclosed quote runs to the end of the text (as spreadsheet apps read it).
 */
export function parseCsv(input: string, options: CsvOptions = {}): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = options.delimiter ?? detectDelimiter(text);
  const maxRows = options.maxRows ?? Number.POSITIVE_INFINITY;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let quotedField = false;
  let i = 0;

  const endField = () => {
    row.push(field);
    field = '';
    quotedField = false;
  };
  const endRow = () => {
    endField();
    // A line with nothing on it is not a row.
    if (!(row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
  };

  while (i < text.length && rows.length < maxRows) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '' && !quotedField) {
      inQuotes = true;
      quotedField = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      endField();
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      endRow();
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (rows.length < maxRows && (field !== '' || row.length > 0 || quotedField)) endRow();
  return rows;
}
