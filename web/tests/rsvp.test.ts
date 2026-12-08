import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { WAKING_UP } from '@/lib/errors';
import { buildInvitationView } from '@/lib/invitation';
import {
  answerLabel,
  buildPersonalRsvpBody,
  buildPublicRsvpBody,
  checkRsvp,
  closedEventSlugs,
  createTokenStore,
  errorOrder,
  giftOptions,
  initialRsvpValues,
  isEventOpen,
  readRsvpResponse,
  replySummary,
  rsvpErrorMessage,
  type RsvpFormValues,
  type RsvpSendResult,
  sendWithRetry,
  tokenKey,
} from '@/lib/rsvp';
import { safeDetails } from '@/lib/server/public-rsvp';
import type { PublicCelebration, PublicEvent } from '@/lib/types';
import { Invitation } from '@/templates';

const events = [
  { slug: 'haldi', title: 'Haldi' },
  { slug: 'wedding', title: 'Wedding' },
];

function values(patch: Partial<RsvpFormValues> = {}): RsvpFormValues {
  return { ...initialRsvpValues(events), ...patch };
}

const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345';

describe('RSVP form checks', () => {
  it('needs a name and a phone or email on the public link', () => {
    const result = checkRsvp(values({ answers: { haldi: { status: 'attending', partySize: '2', giftIntent: 'undecided' }, wedding: { status: '', partySize: '1', giftIntent: 'undecided' } } }), {
      kind: 'public',
      events,
      maxPartySize: 10,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.name).toMatch(/your name/);
    expect(result.errors.contact).toMatch(/phone number or an email/);
  });

  it('accepts a phone or an email, and checks each', () => {
    const base = values({ name: 'Meera', answers: { haldi: { status: 'declined', partySize: '1', giftIntent: 'undecided' }, wedding: { status: '', partySize: '1', giftIntent: 'undecided' } } });
    expect(checkRsvp({ ...base, phone: '+91 98765 43210' }, { kind: 'public', events, maxPartySize: 10 }).ok).toBe(true);
    expect(checkRsvp({ ...base, email: 'meera@example.com' }, { kind: 'public', events, maxPartySize: 10 }).ok).toBe(true);
    const bad = checkRsvp({ ...base, phone: '12', email: 'not-an-email' }, { kind: 'public', events, maxPartySize: 10 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.phone).toBeDefined();
      expect(bad.errors.email).toBeDefined();
      expect(bad.errors.contact).toBeUndefined();
    }
  });

  it('never asks a personal link for a name or contact details', () => {
    const v = values({ answers: { haldi: { status: 'maybe', partySize: '1', giftIntent: 'undecided' }, wedding: { status: '', partySize: '1', giftIntent: 'undecided' } } });
    expect(checkRsvp(v, { kind: 'personal', events, maxPartySize: 2 }).ok).toBe(true);
  });

  it('needs at least one answer, and caps counts', () => {
    const none = checkRsvp(values({ name: 'A', phone: '9876543210' }), { kind: 'public', events, maxPartySize: 10 });
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.errors.answers).toMatch(/at least one/);

    const tooMany = checkRsvp(
      values({ answers: { haldi: { status: 'attending', partySize: '4', giftIntent: 'undecided' }, wedding: { status: '', partySize: '1', giftIntent: 'undecided' } } }),
      { kind: 'personal', events, maxPartySize: 3 },
    );
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.errors['size:haldi']).toBe('Choose from 1 to 3.');
  });

  it('builds responses: declined counts 0, unanswered events are left out, gift only when asked', () => {
    const v = values({
      name: ' Meera ',
      email: 'Meera@Example.com ',
      message: ' Congratulations! ',
      dietary: 'Jain',
      answers: {
        haldi: { status: 'declined', partySize: '3', giftIntent: 'money' },
        wedding: { status: 'attending', partySize: '3', giftIntent: 'money' },
      },
    });
    const result = checkRsvp(v, { kind: 'public', events, maxPartySize: 10, askGift: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.responses).toEqual([
      { eventSlug: 'haldi', status: 'declined', partySize: 0, giftIntent: 'money', message: 'Congratulations!', dietary: 'Jain' },
      { eventSlug: 'wedding', status: 'attending', partySize: 3, giftIntent: 'money', message: 'Congratulations!', dietary: 'Jain' },
    ]);
    const noGift = checkRsvp(v, { kind: 'public', events, maxPartySize: 10, askGift: false });
    expect(noGift.ok && noGift.responses[0].giftIntent).toBeUndefined();

    const body = buildPublicRsvpBody(v, result.responses, { slug: 'aanya-kabir', responseToken: TOKEN });
    expect(body).toEqual({
      slug: 'aanya-kabir',
      name: 'Meera',
      email: 'meera@example.com',
      responses: result.responses,
      responseToken: TOKEN,
      website: '',
    });
    expect(buildPublicRsvpBody(v, result.responses, { slug: 's', responseToken: 'bogus' }).responseToken).toBeUndefined();
    expect(buildPersonalRsvpBody(TOKEN, result.responses)).toEqual({ token: TOKEN, responses: result.responses });
  });

  it('passes the honeypot through as typed', () => {
    const v = values({ website: 'http://spam', answers: { haldi: { status: 'declined', partySize: '1', giftIntent: 'undecided' }, wedding: { status: '', partySize: '1', giftIntent: 'undecided' } } });
    expect(buildPublicRsvpBody(v, [], { slug: 's' }).website).toBe('http://spam');
  });

  it('lists errors in form order', () => {
    expect(errorOrder({ message: 'm', 'size:wedding': 's', name: 'n', contact: 'c' }, events)).toEqual(['name', 'contact', 'size:wedding', 'message']);
  });

  it('prefills from earlier answers', () => {
    const v = initialRsvpValues(events, {
      name: 'Rohan',
      responses: [{ eventSlug: 'wedding', status: 'attending', partySize: 3, giftIntent: 'physical', message: 'See you!', dietary: null }],
    });
    expect(v.name).toBe('Rohan');
    expect(v.answers.wedding).toEqual({ status: 'attending', partySize: '3', giftIntent: 'physical' });
    expect(v.answers.haldi.status).toBe('');
    expect(v.message).toBe('See you!');
  });
});

describe('RSVP display helpers', () => {
  it('offers the registry and money gifts only when turned on', () => {
    expect(giftOptions({ physical: false, money: false })).toEqual([]);
    expect(giftOptions({ physical: true, money: false })).toEqual(['undecided', 'physical', 'none']);
    expect(giftOptions({ physical: true, money: true })).toEqual(['undecided', 'physical', 'money', 'none']);
  });

  it('closes an event at its deadline, and treats "not known yet" as open', () => {
    const deadline = '2027-02-05T18:29:00.000Z';
    expect(isEventOpen({ deadline }, Date.parse(deadline) - 1)).toBe(true);
    expect(isEventOpen({ deadline }, Date.parse(deadline))).toBe(false);
    expect(isEventOpen({ deadline }, null)).toBe(true);
    expect(isEventOpen({ deadline: null }, Date.now())).toBe(true);
  });

  it('summarises a reply', () => {
    expect(answerLabel({ status: 'attending', partySize: 3 })).toBe('Attending, 3 guests');
    expect(answerLabel({ status: 'maybe', partySize: 1 })).toBe('Maybe, 1 guest');
    expect(answerLabel({ status: 'declined', partySize: 0 })).toBe('Can’t make it');
    const lines = replySummary(
      [
        { eventSlug: 'wedding', status: 'attending', partySize: 2, giftIntent: 'money', message: null, dietary: null },
        { eventSlug: 'haldi', status: 'declined', partySize: 0, giftIntent: 'undecided', message: null, dietary: null },
      ],
      events,
    );
    expect(lines.map((l) => `${l.title}: ${l.answer}${l.gift ? ` (${l.gift})` : ''}`)).toEqual([
      'Haldi: Can’t make it',
      'Wedding: Attending, 2 guests (A money gift)',
    ]);
  });
});

describe('RSVP error mapping', () => {
  it('names the closed events', () => {
    expect(closedEventSlugs(['haldi'])).toEqual(['haldi']);
    expect(closedEventSlugs([{ eventSlug: 'haldi' }, { slug: 'wedding' }])).toEqual(['haldi', 'wedding']);
    expect(closedEventSlugs({ eventSlugs: ['haldi'] })).toEqual(['haldi']);
    // The API's shape: the first closed event and all of them.
    expect(closedEventSlugs({ eventSlug: 'haldi', eventSlugs: ['haldi', 'wedding'] })).toEqual(['haldi', 'wedding']);
    expect(closedEventSlugs(null)).toEqual([]);
    expect(rsvpErrorMessage({ code: 'rsvp_closed', details: ['haldi', 'wedding'] }, 409, 'send', events)).toMatch(
      /^Replies for Haldi and Wedding have closed/,
    );
    expect(rsvpErrorMessage({ code: 'rsvp_closed' }, 409, 'send', events)).toBe('Replies have closed for this celebration.');
  });

  it('maps the other codes to plain sentences', () => {
    expect(rsvpErrorMessage({ code: 'network_unavailable' }, 503, 'send')).toBe(WAKING_UP);
    expect(rsvpErrorMessage({ code: 'network_error' }, 0, 'send')).toBe(WAKING_UP);
    expect(rsvpErrorMessage({ code: 'rate_limited' }, 429, 'send')).toMatch(/wait a few minutes/);
    expect(rsvpErrorMessage({ code: 'not_found' }, 404, 'personal')).toMatch(/ask the couple for a new one/);
    expect(rsvpErrorMessage({ code: 'not_found' }, 404, 'send')).toMatch(/isn’t taking replies/);
    expect(rsvpErrorMessage({ code: 'validation_failed', details: [{ path: 'responses/0/partySize' }] }, 400, 'send')).toMatch(
      /guest counts/,
    );
    expect(rsvpErrorMessage({ code: 'validation_failed', details: [{ path: ['email'] }] }, 400, 'send')).toMatch(/email/);
    expect(rsvpErrorMessage({ code: 'validation_failed', details: [{ path: '/phone' }] }, 400, 'send')).toMatch(/phone number or an email/);
    expect(rsvpErrorMessage({ code: 'weird' }, 500, 'send')).toMatch(/on our side/);
    expect(rsvpErrorMessage({ code: 'weird' }, 418, 'send')).toBe('Something went wrong. Please try again.');
  });

  it('passes only safe details back to the browser', () => {
    expect(safeDetails('rsvp_closed', [{ eventSlug: 'haldi', extra: 'x' }])).toEqual(['haldi']);
    expect(safeDetails('validation_failed', [{ path: 'name', message: 'Meera is too long' }])).toEqual([{ path: 'name' }]);
    expect(safeDetails('not_found', { guest: 'secret' })).toBeUndefined();
  });

  it('reads the route handler answer', async () => {
    const ok = await readRsvpResponse<{ a: number }>(Response.json({ ok: true, data: { a: 1 } }, { status: 201 }));
    expect(ok).toEqual({ ok: true, data: { a: 1 } });
    const bad = await readRsvpResponse(Response.json({ ok: false, error: { code: 'rsvp_closed', details: ['haldi'] } }, { status: 409 }));
    expect(bad).toEqual({ ok: false, status: 409, error: { code: 'rsvp_closed', message: 'Request failed', details: ['haldi'] } });
    const html = await readRsvpResponse(new Response('<html>', { status: 502 }));
    expect(html.ok).toBe(false);
    if (!html.ok) expect(html.error.code).toBe('http_502');
  });
});

describe('sending with one retry', () => {
  const okResult: RsvpSendResult<string> = { ok: true, data: 'saved' };

  it('retries once after a network error, with the same body', async () => {
    const bodies: string[] = [];
    const body = JSON.stringify({ responseToken: TOKEN });
    const send = vi.fn(async () => {
      bodies.push(body);
      if (bodies.length === 1) throw new TypeError('Failed to fetch');
      return okResult;
    });
    expect(await sendWithRetry(send)).toEqual(okResult);
    expect(send).toHaveBeenCalledTimes(2);
    expect(new Set(bodies).size).toBe(1);
  });

  it('retries when the website could not reach the API, but only once', async () => {
    const send = vi.fn(async (): Promise<RsvpSendResult<string>> => ({ ok: false, status: 503, error: { code: 'network_unavailable', message: '' } }));
    const result = await sendWithRetry(send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(result.ok).toBe(false);
  });

  it('never retries an answer from the API', async () => {
    const send = vi.fn(async (): Promise<RsvpSendResult<string>> => ({ ok: false, status: 409, error: { code: 'rsvp_closed', message: '' } }));
    await sendWithRetry(send);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('response token storage', () => {
  function memoryStorage(): Storage {
    const map = new Map<string, string>();
    return {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (k) => map.get(k) ?? null,
      key: (i) => [...map.keys()][i] ?? null,
      removeItem: (k) => void map.delete(k),
      setItem: (k, v) => void map.set(k, v),
    };
  }

  it('keeps one token per site', () => {
    const storage = memoryStorage();
    const store = createTokenStore(() => storage);
    store.set('aanya-kabir', TOKEN);
    expect(storage.getItem(tokenKey('aanya-kabir'))).toBe(TOKEN);
    expect(store.get('aanya-kabir')).toBe(TOKEN);
    expect(store.get('other-site')).toBeNull();
    store.clear('aanya-kabir');
    expect(store.get('aanya-kabir')).toBeNull();
  });

  it('ignores malformed tokens', () => {
    const storage = memoryStorage();
    const store = createTokenStore(() => storage);
    store.set('s', 'short');
    expect(storage.length).toBe(0);
    storage.setItem(tokenKey('s'), '<script>');
    expect(store.get('s')).toBeNull();
  });

  it('works without storage: blocked, throwing or missing', () => {
    const throwing = createTokenStore(() => {
      throw new Error('SecurityError');
    });
    expect(() => throwing.set('s', TOKEN)).not.toThrow();
    expect(throwing.get('s')).toBeNull();
    expect(() => throwing.clear('s')).not.toThrow();

    const full = createTokenStore(() => ({
      ...memoryStorage(),
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      getItem: () => {
        throw new Error('blocked');
      },
    }));
    expect(() => full.set('s', TOKEN)).not.toThrow();
    expect(full.get('s')).toBeNull();
    expect(createTokenStore(() => null).get('s')).toBeNull();
  });
});

describe('RSVP in the InvitationView and the template', () => {
  const celebration: PublicCelebration = {
    slug: 'aanya-kabir',
    title: 'Aanya & Kabir',
    partnerNames: { a: 'Aanya', b: 'Kabir' },
    story: null,
    templateId: 'classic',
    templateSettings: {},
    presence: { enabled: false, message: null },
    gifts: { money: true, physical: false },
    timeZone: 'Asia/Kolkata',
    publishedAt: '2026-12-01T00:00:00Z',
  };
  const event = (slug: string, title: string, rsvpOpen: boolean, rsvpDeadline: string | null = null): PublicEvent => ({
    slug,
    kind: slug,
    title,
    description: null,
    startsAt: '2030-02-14T14:00:00.000Z',
    endsAt: null,
    venue: { name: null, address: null, mapUrl: null },
    schedule: [],
    dressCode: null,
    rsvpOpen,
    rsvpDeadline,
  });

  it('includes only events taking replies, with the gift flags and the public cap', () => {
    const view = buildInvitationView({
      celebration,
      events: [event('haldi', 'Haldi', false), event('wedding', 'Wedding', true, '2030-02-01T18:29:00.000Z')],
      siteUrl: 'https://risaina.app',
      mode: 'site',
    });
    expect(view.rsvp?.kind).toBe('public');
    expect(view.rsvp?.events.map((e) => e.slug)).toEqual(['wedding']);
    expect(view.rsvp?.events[0].deadlineLabel).toMatch(/1 February 2030/);
    expect(view.rsvp?.gifts).toEqual({ physical: false, money: true });
    expect(view.rsvp?.maxPartySize).toBe(10);
    expect(view.rsvp?.token).toBeNull();
  });

  it('has no RSVP when no event takes replies', () => {
    const view = buildInvitationView({ celebration, events: [event('haldi', 'Haldi', false)], siteUrl: 'https://risaina.app', mode: 'site' });
    expect(view.rsvp).toBeNull();
  });

  it('prefills a personal link and caps it at partySizeMax', () => {
    const view = buildInvitationView({
      celebration,
      events: [event('wedding', 'Wedding', true)],
      siteUrl: 'https://risaina.app',
      mode: 'personal',
      guest: { name: 'Rohan', household: null, partySizeMax: 3 },
      responses: [{ eventSlug: 'wedding', status: 'attending', partySize: 2, giftIntent: 'money', message: null, dietary: null }],
      token: TOKEN,
    });
    expect(view.rsvp).toMatchObject({ kind: 'personal', guestName: 'Rohan', maxPartySize: 3, token: TOKEN });
    expect(view.rsvp?.existing).toHaveLength(1);
    expect(view.guest?.rsvpNote).toBeNull();
  });

  it('renders the form in the template with labels, fieldsets and a hidden honeypot', () => {
    const view = buildInvitationView({
      celebration,
      events: [event('haldi', 'Haldi', true), event('wedding', 'Wedding', true)],
      siteUrl: 'https://risaina.app',
      mode: 'site',
    });
    const html = renderToStaticMarkup(createElement(Invitation, { view }));
    expect(html).toContain('Will you join us?');
    expect((html.match(/<fieldset/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(html).toContain('<legend');
    expect(html).toContain('Your name');
    const trap = html.match(/<div[^>]*aria-hidden="true"><label[^>]*>Website<\/label>(<input[^>]*>)<\/div>/)?.[1] ?? '';
    expect(trap).toContain('name="website"');
    expect(trap).toContain('tabindex="-1"');
    expect(trap).toMatch(/autoComplete="off"/i);
    expect(html).toContain('Send my reply');
  });

  it('a preview shows the form but cannot send', () => {
    const view = buildInvitationView({
      celebration,
      events: [event('wedding', 'Wedding', true)],
      siteUrl: 'https://risaina.app',
      mode: 'site',
      preview: true,
    });
    const html = renderToStaticMarkup(createElement(Invitation, { view, embedded: true }));
    expect(html).toContain('This is a preview');
    expect(html).toMatch(/<button type="submit"[^>]*disabled/);
  });
});
