import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TemplatePicker } from '@/components/dashboard/design/TemplatePicker';
import { designOf, designProblem, setTemplate } from '@/lib/design';
import { friendlyError } from '@/lib/errors';
import { buildInvitationView } from '@/lib/invitation';
import type { PublicCelebration } from '@/lib/types';
import { Invitation } from '@/templates';
import { ComingSoonPreview, hasComingSoonPreview } from '@/templates/previews';
import {
  comingSoonManifest,
  comingSoonTemplates,
  getManifest,
  isSelectableTemplate,
  resolveSettings,
  selectableTemplates,
  TEMPLATE_MANIFESTS,
} from '@/templates/registry';
import { SAMPLE_COUPLE, sampleInvitationView } from '@/templates/sample';

const PREMIUM = ['heritage', 'garden', 'minimal'];
/** Words that must never appear: nothing is sold (decision D2). */
const SALES = /\b(price|pricing|buy|purchase|upgrade|subscri\w*|waitlist|wait list|notify me|pro plan|unlock)\b|₹/i;

describe('premium templates in the registry (stage 11)', () => {
  it('lists the three premium designs, never selectable', () => {
    expect(comingSoonTemplates().map((m) => m.id)).toEqual(PREMIUM);
    for (const id of PREMIUM) {
      const m = comingSoonManifest(id)!;
      expect(m.tier).toBe('premium');
      expect(m.controls).toEqual([]);
      expect(isSelectableTemplate(id)).toBe(false);
      expect(hasComingSoonPreview(id)).toBe(true);
    }
    expect(selectableTemplates().map((m) => m.id)).toEqual(['classic']);
    expect(TEMPLATE_MANIFESTS.filter((m) => m.tier === 'premium').map((m) => m.id)).toEqual(PREMIUM);
    expect(comingSoonManifest('classic')).toBeNull();
    expect(comingSoonManifest('nope')).toBeNull();
  });

  it('a stored premium id falls back to the default for a real site', () => {
    for (const id of PREMIUM) {
      expect(getManifest(id).id).toBe('classic');
      expect(resolveSettings(id, { accent: 'plum' })).toMatchObject({ accent: 'plum', headingStyle: 'serif' });
      const celebration: PublicCelebration = {
        slug: 'aanya-kabir',
        title: 'Aanya & Kabir',
        partnerNames: { a: 'Aanya', b: 'Kabir' },
        story: null,
        templateId: id,
        templateSettings: { accent: 'emerald' },
        presence: { enabled: false, message: null },
        gifts: { money: false, physical: false },
        timeZone: 'Asia/Kolkata',
        publishedAt: '2026-12-01T00:00:00.000Z',
      };
      const view = buildInvitationView({ celebration, events: [], siteUrl: 'https://risaina.app', mode: 'site' });
      const html = renderToStaticMarkup(createElement(Invitation, { view }));
      // classic's markup with the stored accent, not the premium design
      expect(html).toContain('data-accent="emerald"');
      expect(html).toContain('Aanya');
      expect(html).not.toContain(SAMPLE_COUPLE.a);
    }
  });

  it('the Design form never moves to a premium design or saves one', () => {
    const draft = { templateId: 'classic', settings: { accent: 'plum' } };
    for (const id of PREMIUM) {
      expect(setTemplate(draft, id)).toBe(draft);
      expect(designProblem(id, {})).toBe('template');
      expect(designOf({ templateId: id, templateSettings: {} }).templateId).toBe('classic');
    }
  });

  it('uses the same ids as the server', () => {
    const server = readFileSync(
      fileURLToPath(new URL('../../backend/src/modules/celebrations/templates.ts', import.meta.url)),
      'utf8',
    );
    const premium = [...server.matchAll(/\{ id: '([a-z0-9-]+)', tier: 'premium' \}/g)].map((m) => m[1]);
    expect(premium).toEqual(PREMIUM);
  });

  it('says what happened when the server refuses a premium design', () => {
    expect(friendlyError({ code: 'template_coming_soon' }, 409, 'design')).toBe(
      'That design is coming soon. Your site keeps its current design.',
    );
  });
});

describe('the template picker', () => {
  const render = (value = 'classic') =>
    renderToStaticMarkup(
      createElement(TemplatePicker, {
        name: 'tpl',
        value,
        selectable: selectableTemplates(),
        comingSoon: comingSoonTemplates(),
        onPick: () => {
          throw new Error('not called while rendering');
        },
      }),
    );

  /** The radio for one template, as rendered. */
  const radio = (html: string, id: string) => html.match(new RegExp(`<input[^>]*value="${id}"[^>]*/>`))?.[0] ?? '';

  it('shows classic as selectable and each premium design locked, marked Coming soon, with a Preview', () => {
    const html = render();
    expect(radio(html, 'classic')).toContain('checked=""');
    expect(radio(html, 'classic')).not.toContain('disabled');
    for (const id of PREMIUM) {
      expect(radio(html, id)).toContain('disabled=""');
      expect(radio(html, id)).not.toContain('checked');
      expect(html).toContain(`href="/templates/${id}"`);
      expect(html).toContain(`id="tpl-${id}-soon"`);
    }
    expect(html.match(/>Coming soon</g)).toHaveLength(PREMIUM.length);
    expect(html.match(/>Preview</g)).toHaveLength(PREMIUM.length);
    expect(html).toContain('More designs are coming soon.');
    expect(html).not.toMatch(SALES);
  });

  it('never shows a premium design as chosen, even for a stored premium id', () => {
    const html = render('heritage');
    expect(radio(html, 'heritage')).not.toContain('checked');
    expect(html).not.toContain('checked=""');
  });
});

// --- saving: a premium id never reaches the server --------------------------------------------------

const actionFetch = vi.fn();
vi.mock('@/lib/server/api', () => ({ actionFetch: (...args: unknown[]) => actionFetch(...args) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn(), revalidateTag: vi.fn() }));

describe('updateDesign', () => {
  beforeEach(() => actionFetch.mockReset());

  it('refuses a premium design without sending anything', async () => {
    const { updateDesign } = await import('@/app/dashboard/actions');
    for (const templateId of PREMIUM) {
      const res = await updateDesign('6560a1b2c3d4e5f601234567', { templateId, templateSettings: {}, expectedVersion: 3 });
      expect(res.ok).toBe(false);
    }
    expect(actionFetch).not.toHaveBeenCalled();
  });

  it('shows the Coming soon words when an old tab gets 409 template_coming_soon', async () => {
    const { updateDesign } = await import('@/app/dashboard/actions');
    actionFetch.mockResolvedValueOnce({
      ok: false,
      status: 409,
      error: { code: 'template_coming_soon', message: 'x' },
    });
    const res = await updateDesign('6560a1b2c3d4e5f601234567', { templateId: 'classic', templateSettings: {}, expectedVersion: 3 });
    expect(res).toMatchObject({ ok: false, code: 'template_coming_soon', message: 'That design is coming soon. Your site keeps its current design.' });
  });
});

// --- the sample preview page --------------------------------------------------------------------------

const realData = vi.fn(() => {
  throw new Error('the sample page must not read a real site');
});
vi.mock('@/lib/server/data', () => ({ getCelebration: realData, getMedia: realData, OBJECT_ID: /^[0-9a-f]{24}$/ }));
vi.mock('@/lib/public', () => ({ getPublicCelebration: realData, getPublicEvent: realData }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: () => {
    throw new Error('NEXT_REDIRECT');
  },
}));

describe('/templates/[id]', () => {
  const params = (id: string) => ({ params: Promise.resolve({ id }) });

  it('is built once per premium design, cacheable, never indexed, and 404s anything else', async () => {
    const page = await import('@/app/templates/[id]/page');
    expect(page.dynamicParams).toBe(false);
    expect(page.generateStaticParams()).toEqual(PREMIUM.map((id) => ({ id })));
    const meta = await page.generateMetadata(params('garden'));
    expect(meta.robots).toMatchObject({ index: false, follow: false });
    for (const id of ['classic', 'nope', '']) {
      await expect(page.default(params(id))).rejects.toThrow('NEXT_NOT_FOUND');
    }
  });

  it('renders each design with the sample couple and the Coming soon banner', async () => {
    const { default: Page } = await import('@/app/templates/[id]/page');
    const pages = new Set<string>();
    for (const id of PREMIUM) {
      const html = renderToStaticMarkup(await Page(params(id)));
      expect(html).toContain('Coming soon:</strong> you can’t pick this design yet');
      expect(html).toContain(SAMPLE_COUPLE.a);
      expect(html).toContain(SAMPLE_COUPLE.b);
      expect(html).toContain('Sangeet');
      expect(html).toContain('Pheras');
      // original artwork drawn in code: no images, no outside links
      expect(html).not.toContain('<img');
      expect(html).not.toMatch(/(src|href)="https?:/);
      expect(html).toContain('<svg');
      expect(html).not.toMatch(SALES);
      pages.add(html.replace(/heritage|garden|minimal/gi, ''));
    }
    expect(pages.size).toBe(PREMIUM.length); // three different designs
    expect(realData).not.toHaveBeenCalled();
  });

  it('the preview component renders nothing for a free or unknown id', () => {
    const view = sampleInvitationView('classic', 'https://risaina.app');
    expect(renderToStaticMarkup(createElement(ComingSoonPreview, { templateId: 'classic', view }))).toBe('');
    expect(renderToStaticMarkup(createElement(ComingSoonPreview, { templateId: 'nope', view }))).toBe('');
  });

  it('the sample view is a preview with nothing to send and nothing real', () => {
    const view = sampleInvitationView('heritage', 'https://risaina.app');
    expect(view).toMatchObject({ preview: true, share: null, rsvp: null, registry: null, money: null, cover: null, photosPath: null });
    expect(view.names).toEqual(SAMPLE_COUPLE);
    expect(view.events.every((e) => e.path === null)).toBe(true);
  });
});

describe('premium design sources', () => {
  const root = fileURLToPath(new URL('../src/templates/', import.meta.url));
  const files = PREMIUM.flatMap((id) => readdirSync(join(root, id)).map((f) => join(root, id, f)));

  it('use no images or outside assets, and never mention selling', () => {
    expect(files.length).toBeGreaterThanOrEqual(PREMIUM.length * 3);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/url\(\s*['"]?(https?:|\/\/|data:)/);
      expect(text, file).not.toMatch(/<img|next\/image|https?:\/\//);
      expect(text, file).not.toMatch(SALES);
    }
  });
});
