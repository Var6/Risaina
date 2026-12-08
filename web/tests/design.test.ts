import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type DesignValues,
  designOf,
  designProblem,
  isDesignDirty,
  rebaseDesign,
  sanitizeSettings,
  setSetting,
  setTemplate,
  shownSettings,
} from '@/lib/design';
import { friendlyError } from '@/lib/errors';
import { buildPreviewView, previewAccess, toPublicCelebration, toPublicEvent, withDesign } from '@/lib/preview';
import type { ApiResult, Celebration, CelebrationEvent } from '@/lib/types';
import { resolveSettings } from '@/templates/registry';

const celebration: Celebration = {
  id: '6560a1b2c3d4e5f601234567',
  ownerUserId: '6560a1b2c3d4e5f601234568',
  role: 'owner',
  slug: 'aanya-kabir',
  title: 'Aanya & Kabir',
  partnerNames: { a: 'Aanya', b: 'Kabir' },
  story: null,
  status: 'draft',
  templateId: 'classic',
  templateSettings: {},
  personalLinks: true,
  presence: { enabled: false, message: null },
  gifts: { money: true, physical: false },
  timeZone: 'Asia/Kolkata',
  publishedAt: null,
  version: 3,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
};

const event: CelebrationEvent = {
  id: '6560a1b2c3d4e5f601234569',
  celebrationId: celebration.id,
  slug: 'wedding',
  kind: 'wedding',
  title: 'Wedding',
  description: null,
  startsAt: '2027-02-14T14:00:00.000Z',
  endsAt: null,
  venue: { name: 'The Leela Palace', address: null, mapUrl: null },
  schedule: [],
  dressCode: null,
  rsvpOpen: false,
  rsvpDeadline: null,
  order: 0,
  version: 2,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const design = (settings: Record<string, unknown>, templateId = 'classic'): DesignValues => ({ templateId, settings });

describe('Design form state', () => {
  it('starts from the stored settings, dropping bad known values and keeping unknown keys', () => {
    expect(designOf(celebration)).toEqual(design({}));
    expect(designOf({ ...celebration, templateSettings: { accent: 'teal', headingStyle: 'sans', layout: 'wide' } })).toEqual(
      design({ headingStyle: 'sans', layout: 'wide' }),
    );
    expect(designOf({ ...celebration, templateId: 'gone-template', templateSettings: { accent: 'plum' } })).toEqual(
      design({ accent: 'plum' }),
    );
    expect(sanitizeSettings('classic', 'not an object')).toEqual({});
  });

  it('shows the defaults for keys never chosen', () => {
    expect(shownSettings(design({ accent: 'royal' }))).toEqual({
      accent: 'royal',
      headingStyle: 'serif',
      showCountdown: true,
      showSchedule: true,
    });
  });

  it('is dirty only when what guests see (or a stored extra key) would change', () => {
    const base = design({ layout: 'wide' });
    expect(isDesignDirty(base, base)).toBe(false);
    expect(isDesignDirty(setSetting(base, 'accent', 'rose'), base)).toBe(false); // rose is the default anyway
    expect(isDesignDirty(setSetting(base, 'accent', 'plum'), base)).toBe(true);
    expect(isDesignDirty(setSetting(base, 'showSchedule', false), base)).toBe(true);
    expect(isDesignDirty(setSetting(setSetting(base, 'showSchedule', false), 'showSchedule', true), base)).toBe(false);
    expect(isDesignDirty(design({}), base)).toBe(true);
    expect(isDesignDirty(design({ layout: 'wide' }, 'other'), base)).toBe(true);
    expect(setTemplate(base, 'classic')).toBe(base);
  });

  it('after a version conflict keeps my changes and takes the partner’s for the rest', () => {
    const oldBase = design({ accent: 'rose', showCountdown: true });
    const mine = setSetting(oldBase, 'accent', 'emerald');
    const theirs = design({ accent: 'slate', showCountdown: false, headingStyle: 'sans' });
    expect(rebaseDesign(mine, oldBase, theirs)).toEqual(design({ accent: 'emerald', showCountdown: false, headingStyle: 'sans' }));
    // nothing changed by me: theirs wholesale
    expect(rebaseDesign(oldBase, oldBase, theirs)).toEqual(theirs);
  });

  it('checks a design before saving, as the server does', () => {
    expect(designProblem('classic', {})).toBeNull();
    expect(designProblem('classic', { accent: 'plum', headingStyle: 'sans', showCountdown: false, showSchedule: true, extra: 1 })).toBeNull();
    expect(designProblem('classic', { accent: 'teal' })).toBe('settings');
    expect(designProblem('classic', { showCountdown: 'yes' })).toBe('settings');
    expect(designProblem('classic', [])).toBe('settings');
    expect(designProblem('royal-premium', {})).toBe('template');
    expect(designProblem(undefined, {})).toBe('template');
  });

  it('turns save errors into friendly words', () => {
    const design400 = friendlyError(
      { code: 'validation_failed', details: [{ path: '/templateSettings/accent', message: 'Invalid option' }] },
      400,
      'design',
    );
    expect(design400).toMatch(/design choice/);
    expect(design400).not.toMatch(/templateSettings|Invalid option/);
    expect(friendlyError({ code: 'version_conflict' }, 409, 'design')).toMatch(/saved changes while you were editing/);
    expect(friendlyError({ code: 'network_unavailable' }, 0, 'design')).toMatch(/waking up/);
  });
});

describe('owner preview data', () => {
  it('maps the owner routes into the guest-safe shapes only', () => {
    expect(Object.keys(toPublicCelebration(celebration)).sort()).toEqual(
      ['slug', 'title', 'partnerNames', 'story', 'templateId', 'templateSettings', 'presence', 'gifts', 'timeZone', 'publishedAt'].sort(),
    );
    expect(Object.keys(toPublicEvent(event)).sort()).toEqual(
      ['slug', 'kind', 'title', 'description', 'startsAt', 'endsAt', 'venue', 'schedule', 'dressCode', 'rsvpOpen', 'rsvpDeadline'].sort(),
    );
  });

  it('builds the same InvitationView as the public page, without links to public pages that may not exist yet', () => {
    const view = buildPreviewView({ ...celebration, templateSettings: { accent: 'plum' } }, [event], 'https://risaina.app');
    expect(view.preview).toBe(true);
    expect(view.mode).toBe('site');
    expect(view.settings.accent).toBe('plum');
    expect(view.events[0].path).toBeNull();
    expect(view.events[0].calendar.icsPath).toMatch(/^data:text\/calendar;charset=utf-8,BEGIN%3AVCALENDAR/);
    expect(view.events[0].calendar.googleUrl).toMatch(/^https:\/\/calendar\.google\.com\//);
    expect(view.share?.url).toBe('https://risaina.app/aanya-kabir');
  });

  it('applies unsaved Design choices to the live preview', () => {
    const view = buildPreviewView(celebration, [event], 'https://risaina.app');
    const live = withDesign(view, 'classic', { accent: 'emerald', showSchedule: 'oops' }, resolveSettings);
    expect(live.settings).toMatchObject({ accent: 'emerald', showSchedule: true });
    expect(live.events).toBe(view.events);
  });

  it('lets the owner and partner in, shows others the not-found page, and retries other failures', () => {
    const fail = (status: number, code: string): ApiResult<unknown> => ({ ok: false, status, error: { code, message: code } });
    expect(previewAccess({ ok: true, status: 200, data: {} })).toBe('ok');
    expect(previewAccess(fail(404, 'not_found'))).toBe('not_found');
    expect(previewAccess(fail(403, 'forbidden'))).toBe('not_found');
    expect(previewAccess(fail(400, 'validation_failed'))).toBe('not_found');
    expect(previewAccess(fail(503, 'network_unavailable'))).toBe('error');
    expect(previewAccess(fail(500, 'internal'))).toBe('error');
  });
});

// --- the preview page itself -----------------------------------------------------------------------

const getCelebration = vi.fn();
vi.mock('@/lib/server/data', () => ({
  getCelebration: (id: string) => getCelebration(id),
  // Stage 10's photos, as an older server answers: the preview shows none and still works.
  getMedia: async () => ({ ok: false, status: 404, error: { code: 'not_found', message: 'Not found' } }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const html_ = (el: ReactElement) => renderToStaticMarkup(el);

describe('/dashboard/[id]/preview', () => {
  beforeEach(() => getCelebration.mockReset());
  const params = (id: string) => ({ params: Promise.resolve({ id }) });

  it('is dynamic, never indexed and never cached', async () => {
    const page = await import('@/app/dashboard/[id]/preview/page');
    expect(page.dynamic).toBe('force-dynamic');
    expect(page.metadata.robots).toMatchObject({ index: false, follow: false, nocache: true });
  });

  it('renders the invitation for the owner or partner, with the preview banner', async () => {
    const { default: PreviewPage } = await import('@/app/dashboard/[id]/preview/page');
    for (const role of ['owner', 'partner'] as const) {
      getCelebration.mockResolvedValueOnce({ ok: true, data: { celebration: { ...celebration, role }, events: [event] } });
      const html = html_(await PreviewPage(params(celebration.id)));
      expect(html).toContain('guests can’t see this until you publish');
      expect(html).toContain('Aanya');
      // the preview doesn't link to public event pages (a draft has none) and makes the calendar file itself
      expect(html).not.toContain('href="/aanya-kabir/wedding"');
      expect(html).toContain('href="data:text/calendar');
    }
    expect(getCelebration).toHaveBeenCalledWith(celebration.id);
  });

  it('says so when the site is already published', async () => {
    const { default: PreviewPage } = await import('@/app/dashboard/[id]/preview/page');
    getCelebration.mockResolvedValueOnce({
      ok: true,
      data: { celebration: { ...celebration, status: 'published' }, events: [event] },
    });
    expect(html_(await PreviewPage(params(celebration.id)))).toContain('this is your published site');
  });

  it('shows anyone else the not-found page', async () => {
    const { default: PreviewPage } = await import('@/app/dashboard/[id]/preview/page');
    for (const status of [404, 403, 400]) {
      getCelebration.mockResolvedValueOnce({ ok: false, status, error: { code: 'not_found', message: 'x' } });
      await expect(PreviewPage(params('6560a1b2c3d4e5f60123456a'))).rejects.toThrow('NEXT_NOT_FOUND');
    }
  });

  it('offers a retry when the API is asleep', async () => {
    const { default: PreviewPage } = await import('@/app/dashboard/[id]/preview/page');
    getCelebration.mockResolvedValueOnce({ ok: false, status: 503, error: { code: 'network_unavailable', message: 'x' } });
    const html = html_(await PreviewPage(params(celebration.id)));
    expect(html).toContain('Try again');
    expect(html).toContain('waking up');
  });
});
