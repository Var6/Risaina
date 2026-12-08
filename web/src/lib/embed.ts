import { qrMatrix } from './qr';
import { coupleNames } from './share';

/**
 * The embed widget (`/{slug}/embed`, stage 10) and the share snippets on the Overview: a small card for a couple's
 * own blog or a friend's page, the iframe code to paste, and a QR code to print. Pure, so every string is tested.
 */

export type EmbedTheme = 'light' | 'dark' | 'auto';
export const EMBED_THEMES: readonly EmbedTheme[] = ['light', 'dark', 'auto'];

/** `?theme=` as typed in a pasted snippet: anything else follows the visitor's own setting. */
export function parseEmbedTheme(value: unknown): EmbedTheme {
  const v = Array.isArray(value) ? value[0] : value;
  return v === 'light' || v === 'dark' ? v : 'auto';
}

/** `?event=` when it can be an event slug, else null (the next event). */
export function parseEmbedEvent(value: unknown): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(v) ? v : null;
}

/** "/aanya-kabir/embed" */
export function embedPath(slug: string): string {
  return `/${slug}/embed`;
}

/** The widget's full address, with `?event=` and `?theme=` only when they say something. */
export function embedUrl(site: string, slug: string, options: { event?: string | null; theme?: EmbedTheme } = {}): string {
  const params = new URLSearchParams();
  if (options.event) params.set('event', options.event);
  if (options.theme && options.theme !== 'auto') params.set('theme', options.theme);
  const query = params.toString();
  return `${site.replace(/\/+$/, '')}${embedPath(slug)}${query ? `?${query}` : ''}`;
}

/** Text safe inside a double-quoted HTML attribute. */
export function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The widget is a fixed-height card; this fits the names, the date and place, the countdown and the button. */
export const EMBED_HEIGHT = 340;

/**
 * The code to paste into a website or blog: an iframe with a title for screen readers, lazy loading, no border and
 * no referrer. It holds nothing private: the same as the public site.
 */
export function iframeSnippet(input: {
  site: string;
  slug: string;
  names: { a: string; b: string };
  event?: string | null;
  theme?: EmbedTheme;
}): string {
  const src = embedUrl(input.site, input.slug, { event: input.event, theme: input.theme });
  const couple = coupleNames(input.names);
  const title = couple ? `Invitation: ${couple}` : 'Wedding invitation';
  return `<iframe src="${escapeAttribute(src)}" title="${escapeAttribute(title)}" width="100%" height="${EMBED_HEIGHT}" style="border:0;max-width:480px" loading="lazy" referrerpolicy="no-referrer"></iframe>`;
}

/** The QR code as a standalone SVG file, with the white quiet zone printers need. */
export function qrSvgMarkup(url: string): string {
  const { size, path } = qrMatrix(url);
  const box = size + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${box} ${box}" width="${box * 8}" height="${box * 8}" shape-rendering="crispEdges"><rect x="-4" y="-4" width="${box}" height="${box}" fill="#ffffff"/><path d="${path}" fill="#1b111b"/></svg>`;
}

/** Pixels per QR module for the PNG: about 1,000 px across for a typical link, sharp on a printed card. */
export function qrPngScale(modules: number, target = 1000): number {
  if (!(modules > 0)) return 1;
  return Math.max(4, Math.min(40, Math.round(target / (modules + 8))));
}

/** "aanya-kabir-qr.png": a file name from the slug. */
export function qrFileName(slug: string, extension: 'png' | 'svg'): string {
  const base = slug.replace(/[^a-z0-9-]/g, '').slice(0, 60) || 'invitation';
  return `${base}-qr.${extension}`;
}

/** The event the widget shows: the one asked for, else the next one still ahead (or under way), else the last. */
export function pickEmbedEvent<T extends { slug: string; startsAt: string; endsAt: string | null }>(
  events: T[],
  now: number,
  wanted: string | null,
): T | null {
  if (events.length === 0) return null;
  if (wanted) {
    const match = events.find((e) => e.slug === wanted);
    if (match) return match;
  }
  const sorted = [...events].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const SIX_HOURS = 6 * 60 * 60 * 1000;
  const upcoming = sorted.find((e) => {
    const end = e.endsAt ? Date.parse(e.endsAt) : Date.parse(e.startsAt) + SIX_HOURS;
    return end > now;
  });
  return upcoming ?? sorted[sorted.length - 1];
}
