import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildInvitationView } from '@/lib/invitation';
import type { PublicCelebration, PublicEvent } from '@/lib/types';
import { Invitation } from '@/templates';
import { CLASSIC_ACCENTS, CLASSIC_HEADING_STYLES, classicManifest } from '@/templates/classic/manifest';
import { CLASSIC_PALETTES, type ClassicPalette } from '@/templates/classic/palettes';
import { DEFAULT_TEMPLATE_ID, getManifest, resolveSettings, selectableTemplates, TEMPLATE_MANIFESTS } from '@/templates/registry';

const DEFAULTS = { accent: 'rose', headingStyle: 'serif', showCountdown: true, showSchedule: true };

describe('template registry', () => {
  it('lists classic as the free default, with a manifest for every template', () => {
    expect(DEFAULT_TEMPLATE_ID).toBe('classic');
    expect(TEMPLATE_MANIFESTS.map((m) => m.id)).toContain('classic');
    expect(new Set(TEMPLATE_MANIFESTS.map((m) => m.id)).size).toBe(TEMPLATE_MANIFESTS.length);
    for (const m of TEMPLATE_MANIFESTS) {
      expect(['free', 'premium']).toContain(m.tier);
      expect(m.name.trim()).not.toBe('');
      expect(m.description.trim()).not.toBe('');
      // the defaults pass the template's own schema, and every control edits a known setting
      expect(m.settingsSchema.safeParse(m.defaults).success, m.id).toBe(true);
      for (const control of m.controls) expect(Object.keys(m.defaults)).toContain(control.key);
    }
    expect(selectableTemplates().every((m) => m.tier === 'free')).toBe(true);
    expect(selectableTemplates().map((m) => m.id)).toContain('classic');
  });

  it('falls back to the default template for an unknown or missing id', () => {
    expect(getManifest('classic').id).toBe('classic');
    expect(getManifest('art-deco-premium').id).toBe('classic');
    expect(getManifest(undefined).id).toBe('classic');
    expect(getManifest(null).id).toBe('classic');
  });
});

describe('resolveSettings', () => {
  it('gives the defaults for nothing stored', () => {
    expect(resolveSettings('classic', {})).toEqual(DEFAULTS);
    expect(resolveSettings('classic', undefined)).toEqual(DEFAULTS);
    expect(resolveSettings('classic', null)).toEqual(DEFAULTS);
  });

  it('merges valid stored values over the defaults', () => {
    expect(resolveSettings('classic', { accent: 'emerald', showSchedule: false })).toEqual({
      ...DEFAULTS,
      accent: 'emerald',
      showSchedule: false,
    });
    expect(resolveSettings('classic', { accent: 'slate', headingStyle: 'sans', showCountdown: false, showSchedule: false })).toEqual({
      accent: 'slate',
      headingStyle: 'sans',
      showCountdown: false,
      showSchedule: false,
    });
  });

  it('drops invalid values key by key and ignores unknown keys', () => {
    expect(
      resolveSettings('classic', {
        accent: 'teal',
        headingStyle: 'sans',
        showCountdown: 'no',
        showSchedule: null,
        palette: 'rose',
        layout: { wide: true },
      }),
    ).toEqual({ ...DEFAULTS, headingStyle: 'sans' });
    expect(resolveSettings('classic', { accent: 'Rose' }).accent).toBe('rose');
    expect(resolveSettings('classic', { accent: ['rose'] }).accent).toBe('rose');
  });

  it('never throws on bad stored data', () => {
    const hostile = Object.defineProperty({}, 'accent', {
      enumerable: true,
      get() {
        throw new Error('boom');
      },
    });
    for (const raw of ['rose', 42, true, [], ['accent'], hostile, Object.create(null), { __proto__: { accent: 'plum' } }]) {
      expect(() => resolveSettings('classic', raw)).not.toThrow();
      expect(resolveSettings('classic', raw)).toEqual(DEFAULTS);
    }
    expect(resolveSettings('no-such-template', { accent: 'plum' })).toEqual({ ...DEFAULTS, accent: 'plum' });
  });
});

describe('classic manifest and the server agree', () => {
  // Read as text so this test needs nothing installed in backend/.
  const server = readFileSync(
    fileURLToPath(new URL('../../backend/src/modules/celebrations/templates.ts', import.meta.url)),
    'utf8',
  );
  const list = (name: string) => {
    const match = server.match(new RegExp(`${name} = \\[([^\\]]*)\\] as const`));
    expect(match, name).not.toBeNull();
    return [...match![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  };

  it('allows the same accents and heading styles', () => {
    expect(list('CLASSIC_ACCENTS')).toEqual([...CLASSIC_ACCENTS]);
    expect(list('CLASSIC_HEADING_STYLES')).toEqual([...CLASSIC_HEADING_STYLES]);
    expect(Object.keys(CLASSIC_PALETTES)).toEqual([...CLASSIC_ACCENTS]);
  });

  it('knows the same keys with the same kinds of value, and keeps unknown keys', () => {
    const block = server.match(/ClassicSettings = z\.looseObject\(\{([\s\S]*?)\}\);/);
    expect(block).not.toBeNull();
    const keys = Object.fromEntries([...block![1].matchAll(/(\w+): z\.(\w+)\(/g)].map((m) => [m[1], m[2]]));
    expect(keys).toEqual({ accent: 'enum', headingStyle: 'enum', showCountdown: 'boolean', showSchedule: 'boolean' });
    expect(Object.keys(classicManifest.defaults).sort()).toEqual(Object.keys(keys).sort());

    const schema = classicManifest.settingsSchema;
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({ fromANewerWebsite: 1 }).success).toBe(true);
    expect(schema.parse({ accent: 'royal', extra: 'kept' })).toEqual({ accent: 'royal', extra: 'kept' });
    for (const bad of [{ accent: 'teal' }, { accent: null }, { headingStyle: 'script' }, { showCountdown: 'yes' }, { showSchedule: 1 }]) {
      expect(schema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

/** WCAG 2.x relative luminance and contrast ratio. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('classic palettes meet WCAG AA', () => {
  const TEXT: Array<keyof ClassicPalette> = ['text', 'muted', 'accent', 'primary'];
  const BACKGROUNDS: Array<keyof ClassicPalette> = ['bg', 'surface', 'soft', 'glow'];

  it('checks the contrast maths against known values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  for (const accent of CLASSIC_ACCENTS) {
    it(`${accent}: every text colour is at least 4.5:1 on every background, and outlines 3:1`, () => {
      const p: ClassicPalette = CLASSIC_PALETTES[accent];
      for (const fg of TEXT) {
        for (const bg of BACKGROUNDS) {
          expect(contrast(p[fg], p[bg]), `${accent} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      // filled buttons, and their hover colour (--primary-hover is the text colour)
      expect(contrast(p.onPrimary, p.primary), `${accent} button`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.onPrimary, p.text), `${accent} button hover`).toBeGreaterThanOrEqual(4.5);
      // outlines of pills and buttons, and the focus ring (primary), against the page and cards
      for (const bg of ['bg', 'surface'] as const) {
        expect(contrast(p.borderStrong, p[bg]), `${accent} outline on ${bg}`).toBeGreaterThanOrEqual(3);
        expect(contrast(p.primary, p[bg]), `${accent} focus ring on ${bg}`).toBeGreaterThanOrEqual(3);
      }
    });
  }
});

const celebration: PublicCelebration = {
  slug: 'aanya-kabir',
  title: 'Our wedding',
  partnerNames: { a: 'Aanya', b: 'Kabir' },
  story: 'We met at college.',
  templateId: 'classic',
  templateSettings: {},
  presence: { enabled: false, message: null },
  gifts: { money: false, physical: false },
  timeZone: 'Asia/Kolkata',
  publishedAt: '2026-12-01T00:00:00Z',
};
const wedding: PublicEvent = {
  slug: 'wedding',
  kind: 'wedding',
  title: 'Wedding',
  description: null,
  startsAt: '2030-02-14T14:00:00.000Z',
  endsAt: null,
  venue: { name: 'The Leela Palace', address: null, mapUrl: null },
  schedule: [{ time: '19:30', title: 'Pheras', note: null }],
  dressCode: null,
  rsvpOpen: false,
  rsvpDeadline: null,
};

function render(templateSettings: Record<string, unknown>, templateId = 'classic') {
  const view = buildInvitationView({
    celebration: { ...celebration, templateId, templateSettings },
    events: [wedding],
    siteUrl: 'https://risaina.app',
    mode: 'site',
  });
  return { view, html: renderToStaticMarkup(createElement(Invitation, { view })) };
}

describe('classic template', () => {
  it('puts the resolved settings on the InvitationView', () => {
    expect(render({}).view.settings).toEqual(DEFAULTS);
    expect(render({ accent: 'plum', bogus: 1, showSchedule: 'x' }).view.settings).toEqual({ ...DEFAULTS, accent: 'plum' });
    expect(render({ accent: 'plum' }).view.templateSettings).toEqual({ accent: 'plum' });
  });

  it('renders each accent and heading style, and an unknown template as classic', () => {
    for (const accent of CLASSIC_ACCENTS) {
      const { html } = render({ accent });
      expect(html).toContain(`data-accent="${accent}"`);
      expect(html).toContain(`--primary:${CLASSIC_PALETTES[accent].primary}`);
    }
    expect(render({ headingStyle: 'sans' }).html).toContain('data-heading="sans"');
    expect(render({ accent: 'teal' }).html).toContain('data-accent="rose"');
    expect(render({ accent: 'emerald' }, 'no-such-template').html).toContain('data-accent="emerald"');
  });

  it('respects showSchedule and showCountdown', () => {
    const on = render({}).html;
    expect(on).toContain('Pheras');
    expect(on).toContain('Wedding'); // the countdown label
    const noSchedule = render({ showSchedule: false }).html;
    expect(noSchedule).not.toContain('Pheras');
    expect(noSchedule).not.toContain('>Schedule<');
    // the countdown line carries the main event's label; without it, the label is gone from the hero
    const withCountdown = (on.match(/Wedding/g) ?? []).length;
    const withoutCountdown = (render({ showCountdown: false }).html.match(/Wedding/g) ?? []).length;
    expect(withoutCountdown).toBe(withCountdown - 1);
  });

  it('renders as a page, or embedded without a second <main> for the dashboard preview', () => {
    const { view, html } = render({});
    expect(html).toContain('<main');
    const embedded = renderToStaticMarkup(createElement(Invitation, { view, embedded: true }));
    expect(embedded).not.toContain('<main');
    expect(embedded).not.toContain('id="main"');
  });
});
