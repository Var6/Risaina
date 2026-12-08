/**
 * Passing the API's RSVP CSV on to the browser (stage 5). The API builds the file (UTF-8 with a BOM, cells that
 * start with = + - @ prefixed so spreadsheets don't run them); the website only streams it through with the
 * session cookie, so the browser never builds a CSV and never holds a token.
 */

export const DEFAULT_EXPORT_NAME = 'rsvps.csv';

/** The API's Content-Disposition when it is a plain attachment header, else a safe one of our own. */
export function exportDisposition(upstream: string | null, fallbackName: string = DEFAULT_EXPORT_NAME): string {
  const value = upstream?.trim();
  if (value && /^attachment\b/i.test(value) && !/[\r\n]/.test(value) && value.length <= 400) return value;
  const safe = fallbackName.replace(/[^A-Za-z0-9._-]+/g, '-') || DEFAULT_EXPORT_NAME;
  return `attachment; filename="${safe}"`;
}

/**
 * The response for the browser: the API's body streamed as is, its type and file name kept, never cached or
 * sniffed. Content-Length is left out (fetch may have decompressed the body).
 */
export function exportResponse(upstream: Response, fallbackName: string = DEFAULT_EXPORT_NAME): Response {
  const type = upstream.headers.get('content-type');
  return new Response(upstream.body, {
    status: 200,
    headers: {
      'content-type': type && /^text\/csv\b/i.test(type) ? type : 'text/csv; charset=utf-8',
      'content-disposition': exportDisposition(upstream.headers.get('content-disposition'), fallbackName),
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
    },
  });
}
