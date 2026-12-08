import { buildCustomRoute } from 'next/dist/lib/build-custom-route';
import { describe, expect, it } from 'vitest';
import nextConfig, { EMBED_SOURCE, NOT_EMBED_SOURCE } from '../next.config';
import {
  embedPath,
  embedUrl,
  escapeAttribute,
  iframeSnippet,
  parseEmbedEvent,
  parseEmbedTheme,
  pickEmbedEvent,
  qrFileName,
  qrPngScale,
  qrSvgMarkup,
} from '@/lib/embed';
import { invitationShareText } from '@/lib/share';

type Header = { key: string; value: string };

/**
 * The headers a path gets, matched the way Next.js and Vercel match them: each `source` compiled to the regex in the
 * routes manifest (next/dist/lib/build-custom-route), every matching rule applied in order, later keys winning.
 */
async function headersFor(path: string): Promise<Record<string, string>> {
  const rules = await nextConfig.headers!();
  const out: Record<string, string> = {};
  for (const rule of rules) {
    const built = buildCustomRoute('header', rule) as { regex: string };
    if (!new RegExp(built.regex, 'i').test(path)) continue;
    for (const h of rule.headers as Header[]) out[h.key] = h.value;
  }
  return out;
}

describe('framing headers (stage 10)', () => {
  it('lets only /{slug}/embed be framed', async () => {
    for (const path of ['/aanya-kabir/embed', '/aanya-kabir/embed/', '/a1b/embed']) {
      const h = await headersFor(path);
      expect(h['X-Frame-Options'], path).toBeUndefined();
      expect(h['Content-Security-Policy'], path).toBe('frame-ancestors *');
      expect(h['X-Robots-Tag'], path).toContain('noindex');
      // The other protections still apply.
      expect(h['X-Content-Type-Options'], path).toBe('nosniff');
      expect(h['Strict-Transport-Security'], path).toContain('max-age=');
    }
  });

  it('keeps X-Frame-Options: DENY everywhere else', async () => {
    for (const path of [
      '/',
      '/dashboard',
      '/dashboard/abc/photos',
      '/dashboard/embed',
      '/join/embed',
      '/api/embed',
      '/i/embed',
      '/aanya-kabir',
      '/aanya-kabir/photos',
      '/aanya-kabir/wedding',
      '/aanya-kabir/embedded',
      '/aanya-kabir/embed/more',
      '/aanya-kabir/wedding/embed',
      '/embed',
      '/i/AbCdEfGhIjKlMnOpQrStUvWxYz012345',
      '/_next/static/chunk.js',
      '/privacy',
    ]) {
      const h = await headersFor(path);
      expect(h['X-Frame-Options'], path).toBe('DENY');
      expect(h['Content-Security-Policy'], path).toBeUndefined();
    }
  });

  it('exports the two sources it uses', async () => {
    const rules = await nextConfig.headers!();
    expect(rules.some((r) => r.source === EMBED_SOURCE)).toBe(true);
    expect(rules.some((r) => r.source === NOT_EMBED_SOURCE)).toBe(true);
    // Nothing else sends X-Frame-Options.
    const withFrame = rules.filter((r) => (r.headers as Header[]).some((h) => h.key === 'X-Frame-Options'));
    expect(withFrame.map((r) => r.source)).toEqual([NOT_EMBED_SOURCE]);
  });

  it('keeps the personal link and preview rules', async () => {
    const personal = await headersFor('/i/AbCdEfGhIjKlMnOpQrStUvWxYz012345');
    expect(personal['Referrer-Policy']).toBe('no-referrer');
    expect(personal['Cache-Control']).toBe('private, no-store');
    expect((await headersFor('/aanya-kabir'))['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
  });
});

describe('embed snippets', () => {
  const site = 'https://risaina.app';
  const names = { a: 'Aanya', b: 'Kabir' };

  it('builds the widget address with only the options that say something', () => {
    expect(embedPath('aanya-kabir')).toBe('/aanya-kabir/embed');
    expect(embedUrl(site, 'aanya-kabir')).toBe('https://risaina.app/aanya-kabir/embed');
    expect(embedUrl(`${site}/`, 'aanya-kabir', { theme: 'auto' })).toBe('https://risaina.app/aanya-kabir/embed');
    expect(embedUrl(site, 'aanya-kabir', { theme: 'dark', event: 'wedding' })).toBe('https://risaina.app/aanya-kabir/embed?event=wedding&theme=dark');
  });

  it('makes the iframe code: titled, lazy, borderless, no referrer', () => {
    expect(iframeSnippet({ site, slug: 'aanya-kabir', names })).toBe(
      '<iframe src="https://risaina.app/aanya-kabir/embed" title="Invitation: Aanya &amp; Kabir" width="100%" height="340" style="border:0;max-width:480px" loading="lazy" referrerpolicy="no-referrer"></iframe>',
    );
    const withOptions = iframeSnippet({ site, slug: 'aanya-kabir', names, event: 'wedding', theme: 'light' });
    expect(withOptions).toContain('src="https://risaina.app/aanya-kabir/embed?event=wedding&amp;theme=light"');
  });

  it('escapes names so they can never break out of the attribute', () => {
    expect(escapeAttribute('"><script>&')).toBe('&quot;&gt;&lt;script&gt;&amp;');
    const snippet = iframeSnippet({ site, slug: 'x-y', names: { a: 'A"><script>alert(1)</script>', b: 'B' } });
    expect(snippet).not.toContain('<script>');
    expect(snippet.match(/<iframe /g)).toHaveLength(1);
  });

  it('reads ?theme= and ?event= safely', () => {
    expect(parseEmbedTheme('dark')).toBe('dark');
    expect(parseEmbedTheme(['light', 'dark'])).toBe('light');
    expect(parseEmbedTheme('blue')).toBe('auto');
    expect(parseEmbedTheme(undefined)).toBe('auto');
    expect(parseEmbedEvent('wedding')).toBe('wedding');
    expect(parseEmbedEvent('../x')).toBeNull();
    expect(parseEmbedEvent('Wedding')).toBeNull();
    expect(parseEmbedEvent(undefined)).toBeNull();
  });

  it('picks the event asked for, else the next one, else the last', () => {
    const events = [
      { slug: 'haldi', startsAt: '2027-02-10T05:00:00Z', endsAt: null },
      { slug: 'wedding', startsAt: '2027-02-13T13:00:00Z', endsAt: '2027-02-13T18:00:00Z' },
    ];
    expect(pickEmbedEvent(events, Date.parse('2027-01-01T00:00:00Z'), null)?.slug).toBe('haldi');
    expect(pickEmbedEvent(events, Date.parse('2027-02-11T00:00:00Z'), null)?.slug).toBe('wedding');
    // Under way still counts as next.
    expect(pickEmbedEvent(events, Date.parse('2027-02-13T15:00:00Z'), null)?.slug).toBe('wedding');
    expect(pickEmbedEvent(events, Date.parse('2027-03-01T00:00:00Z'), null)?.slug).toBe('wedding');
    expect(pickEmbedEvent(events, Date.parse('2027-01-01T00:00:00Z'), 'wedding')?.slug).toBe('wedding');
    expect(pickEmbedEvent(events, Date.parse('2027-01-01T00:00:00Z'), 'nope')?.slug).toBe('haldi');
    expect(pickEmbedEvent([], 0, null)).toBeNull();
  });

  it('draws the QR as a standalone SVG with a white quiet zone, and names the files', () => {
    const svg = qrSvgMarkup('https://risaina.app/aanya-kabir');
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toMatch(/<path d="M\d/);
    expect(qrFileName('aanya-kabir', 'png')).toBe('aanya-kabir-qr.png');
    expect(qrFileName('', 'svg')).toBe('invitation-qr.svg');
    expect(qrPngScale(25)).toBe(30);
    expect(qrPngScale(57)).toBe(15);
    expect(qrPngScale(0)).toBe(1);
  });

  it('shares the same WhatsApp message as the public site', () => {
    expect(invitationShareText({ names, url: `${site}/aanya-kabir`, dateLabel: 'Saturday, 13 February 2027' })).toBe(
      'You’re invited to celebrate with Aanya & Kabir on Saturday, 13 February 2027! 💐 All the details are here: https://risaina.app/aanya-kabir',
    );
  });
});
