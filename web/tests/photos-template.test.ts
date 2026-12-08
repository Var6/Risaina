import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildInvitationView, type InvitationMode } from '@/lib/invitation';
import { buildPreviewView } from '@/lib/preview';
import type { Celebration, CelebrationEvent, PublicCelebration, PublicEvent } from '@/lib/types';
import { stepIndex } from '@/components/public/photos/PhotoGallery';
import { Invitation } from '@/templates';

const celebration: PublicCelebration = {
  slug: 'aanya-kabir',
  title: 'Aanya & Kabir',
  partnerNames: { a: 'Aanya', b: 'Kabir' },
  story: null,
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
  startsAt: '2027-02-14T14:00:00.000Z',
  endsAt: null,
  venue: { name: 'The Leela Palace', address: null, mapUrl: null },
  schedule: [],
  dressCode: null,
  rsvpOpen: false,
  rsvpDeadline: null,
};

const photo = (i: number) => ({
  id: `g${i}`,
  url: `https://storage.example/signed/g${i}.jpg`,
  thumbUrl: `https://storage.example/signed/g${i}.thumb.jpg`,
  caption: i === 1 ? 'Our first trip' : null,
  width: 2560,
  height: 1920,
});

const COVER = { url: 'https://storage.example/signed/cover.jpg', thumbUrl: 'https://storage.example/signed/cover.thumb.jpg', width: 2560, height: 1440 };
const ALBUM = { title: 'Full album on Google Photos', url: 'https://photos.app.goo.gl/abc' };

function render(input: { mode?: InvitationMode; events?: PublicEvent[]; extra?: Record<string, unknown> } = {}) {
  const view = buildInvitationView({
    celebration,
    events: input.events ?? [wedding],
    siteUrl: 'https://risaina.app',
    mode: input.mode ?? 'site',
    ...(input.extra ?? {}),
  });
  return { view, html: renderToStaticMarkup(createElement(Invitation, { view })) };
}

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe('classic template: cover photo (stage 10)', () => {
  it('shows the cover in the hero, sized, with no referrer', () => {
    const { html } = render({ extra: { cover: COVER } });
    expect(html).toContain('src="https://storage.example/signed/cover.jpg"');
    expect(html).toMatch(/<img[^>]*src="https:\/\/storage.example\/signed\/cover.jpg"[^>]*>/);
    const tag = html.match(/<img[^>]*cover.jpg"[^>]*>/)![0].toLowerCase();
    expect(tag).toContain('referrerpolicy="no-referrer"');
    expect(tag).toContain('width="2560"');
    expect(tag).toContain('height="1440"');
    expect(tag).toContain('srcset="https://storage.example/signed/cover.thumb.jpg 640w, https://storage.example/signed/cover.jpg 2560w"');
  });

  it('falls back to the template’s artwork with no cover, an unsafe one, or an older server', () => {
    expect(render().html).not.toContain('cover.jpg');
    expect(render({ extra: { cover: null } }).html).not.toContain('<figure');
    expect(render({ extra: { cover: { url: 'javascript:alert(1)' } } }).html).not.toContain('javascript:');
  });

  it('reads the cover from inside `celebration` too', () => {
    const view = buildInvitationView({
      celebration: { ...celebration, cover: COVER } as PublicCelebration,
      events: [wedding],
      siteUrl: 'https://risaina.app',
      mode: 'site',
    });
    expect(view.cover?.url).toBe(COVER.url);
  });
});

describe('classic template: gallery and album links (stage 10)', () => {
  it('shows the first 9 thumbnails, lazy and sized, with “See all photos”', () => {
    const gallery = Array.from({ length: 12 }, (_, i) => photo(i + 1));
    const { html, view } = render({ extra: { gallery, albumLinks: [ALBUM] } });
    expect(view.gallery).toHaveLength(12);
    expect(count(html, '.thumb.jpg"')).toBe(9);
    expect(html).not.toContain('g10.thumb.jpg');
    expect(html).toContain('loading="lazy"');
    expect(html).toMatch(/<img[^>]*g1\.thumb\.jpg"[^>]*width="640"[^>]*height="480"/);
    expect(html).toContain('href="/aanya-kabir/photos"');
    expect(html).toContain('See all 12 photos');
    // The full photo loads only in the lightbox, which is closed.
    expect(html).not.toContain('signed/g1.jpg"');
    expect(html).toContain('aria-label="Open Our first trip"');
    expect(html).toContain('<dialog');
  });

  it('has no “See all” link with 9 or fewer', () => {
    const { html } = render({ extra: { gallery: [photo(1), photo(2)] } });
    expect(count(html, '.thumb.jpg"')).toBe(2);
    expect(html).not.toContain('See all');
  });

  it('shows album links as buttons that leave with no referrer', () => {
    const { html } = render({ extra: { albumLinks: [ALBUM] } });
    const link = html.match(/<a[^>]*photos\.app\.goo\.gl[^>]*>/)![0];
    expect(link).toContain('rel="noopener noreferrer"');
    expect(link).toContain('target="_blank"');
    expect(link.toLowerCase()).toContain('referrerpolicy="no-referrer"');
    expect(html).toContain('Full album on Google Photos');
  });

  it('every user image goes out with no referrer', () => {
    const { html } = render({ extra: { cover: COVER, gallery: [photo(1), photo(2)] } });
    const imgs = html.match(/<img[^>]*>/g) ?? [];
    expect(imgs.length).toBe(3);
    for (const img of imgs) expect(img.toLowerCase()).toContain('referrerpolicy="no-referrer"');
  });

  it('shows nothing new for an older server', () => {
    const { html, view } = render();
    expect(view.gallery).toEqual([]);
    expect(view.albumLinks).toEqual([]);
    expect(html).not.toContain('id="photos-title"');
  });

  it('leaves photos off an event’s page and the gift pages', () => {
    const extra = { cover: COVER, gallery: [photo(1)], albumLinks: [ALBUM] };
    expect(render({ mode: 'event', extra }).html).not.toContain('thumb.jpg');
    expect(render({ mode: 'event', extra }).html).not.toContain('cover.jpg');
  });

  it('the photos page shows every photo and the album links, without the cover', () => {
    const gallery = Array.from({ length: 14 }, (_, i) => photo(i + 1));
    const { html } = render({ mode: 'photos', extra: { cover: COVER, gallery, albumLinks: [ALBUM] } });
    expect(count(html, '.thumb.jpg"')).toBe(14);
    expect(html).toContain('<h1 id="photos-title"');
    expect(html).toContain('Full album on Google Photos');
    expect(html).not.toContain('cover.jpg');
    expect(html).not.toContain('See all');
    expect(html).toContain('Back to the invitation');
  });

  it('the photos page says so when there are none', () => {
    expect(render({ mode: 'photos' }).html).toContain('No photos here yet');
  });

  it('a personal invitation shows the photos too', () => {
    const view = buildInvitationView({
      celebration,
      events: [wedding],
      guest: { name: 'Rohan', household: null, partySizeMax: 1 },
      siteUrl: 'https://risaina.app',
      mode: 'personal',
      token: 'A'.repeat(32),
      gallery: [photo(1)],
      cover: COVER,
    });
    const html = renderToStaticMarkup(createElement(Invitation, { view }));
    expect(html).toContain('g1.thumb.jpg');
    expect(html).toContain('cover.jpg');
    // The "See all" link never carries the token.
    expect(html).not.toContain('A'.repeat(32));
  });

  it('moves around the lightbox, wrapping at either end', () => {
    expect(stepIndex(0, 1, 3)).toBe(1);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
});

describe('classic template: an event’s invitation (stage 10)', () => {
  const withInvitation = (invitation: unknown): PublicEvent => ({ ...wedding, invitation });

  it('template mode shows the design’s own invitation only', () => {
    const { html, view } = render({ events: [withInvitation({ mode: 'template', items: [] })] });
    expect(view.events[0].invitation).toEqual({ mode: 'template', items: [] });
    expect(html).not.toContain('Open the invitation');
    expect(render({ events: [wedding] }).view.events[0].invitation.mode).toBe('template');
  });

  it('media mode shows pictures inline, a PDF as a link and a page as a button', () => {
    const { html } = render({
      events: [
        withInvitation({
          mode: 'media',
          items: [
            { type: 'image', url: 'https://storage.example/signed/inv.jpg', thumbUrl: 'https://storage.example/signed/inv.thumb.jpg', caption: null, width: 1200, height: 1700 },
            { type: 'pdf', url: 'https://storage.example/signed/card.pdf', thumbUrl: null, caption: null, width: null, height: null },
            { type: 'link', url: 'https://www.canva.com/design/abc/view', thumbUrl: null, caption: 'Our Canva card', width: null, height: null },
          ],
        }),
      ],
    });
    const img = html.match(/<img[^>]*inv\.jpg"[^>]*>/)![0];
    expect(img).toContain('alt="Invitation for Wedding"');
    expect(img).toContain('width="1200"');
    expect(img.toLowerCase()).toContain('referrerpolicy="no-referrer"');
    expect(html).toContain('Open the invitation (PDF)');
    const pdfLink = html.match(/<a[^>]*card\.pdf"[^>]*>/)![0];
    expect(pdfLink).toContain('rel="noopener noreferrer"');
    expect(pdfLink.toLowerCase()).toContain('referrerpolicy="no-referrer"');
    expect(html).toContain('Our Canva card');
    expect(html).toMatch(/<a[^>]*canva\.com[^>]*rel="noopener noreferrer"/);
  });

  it('broken pictures left out by the server leave the design’s invitation, not an empty box', () => {
    // The server dropped the only (broken) external picture: media mode with no items reads as the template.
    const { html, view } = render({ events: [withInvitation({ mode: 'media', items: [] })] });
    expect(view.events[0].invitation.mode).toBe('template');
    expect(html).not.toContain('Invitation for Wedding');
    // Anything unsafe is dropped too.
    const unsafe = render({ events: [withInvitation({ mode: 'media', items: [{ type: 'link', url: 'javascript:alert(1)' }] })] });
    expect(unsafe.html).not.toContain('javascript:');
  });
});

describe('the owner’s preview (stage 10)', () => {
  const owner: Celebration = {
    ...celebration,
    id: 'c'.repeat(24),
    ownerUserId: 'u1',
    role: 'owner',
    status: 'draft',
    personalLinks: false,
    version: 1,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const event: CelebrationEvent = { ...wedding, invitation: null, id: 'e'.repeat(24), celebrationId: owner.id, order: 0, version: 1, createdAt: '', updatedAt: '' };

  it('shows the photos but never links to the public photos page', () => {
    const view = buildPreviewView(owner, [event], 'https://risaina.app', { cover: COVER, gallery: Array.from({ length: 10 }, (_, i) => photo(i + 1)), albumLinks: [] });
    expect(view.photosPath).toBeNull();
    const html = renderToStaticMarkup(createElement(Invitation, { view }));
    expect(html).toContain('cover.jpg');
    expect(html).not.toContain('/aanya-kabir/photos');
    expect(buildPreviewView(owner, [event], 'https://risaina.app').gallery).toEqual([]);
  });
});
