import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WAKING_UP } from '@/lib/errors';
import { buildInvitationView } from '@/lib/invitation';
import { formatRupees, groupIndian, MAX_PAISE, paiseToRupeesInput, rupeesToPaise } from '@/lib/money';
import {
  availabilityLabel,
  buildReserveBody,
  checkReserve,
  createManageTokenStore,
  createPersonalStore,
  emptyReserveValues,
  IDEMPOTENCY_KEY_PATTERN,
  initialListState,
  isHttpsUrl,
  keepKeyAfter,
  listView,
  manageKey,
  maxReservable,
  mineByItem,
  mineQuery,
  newIdempotencyKey,
  normalizeMine,
  normalizePublicItems,
  personalKey,
  registryErrorMessage,
  registryListReducer,
  type RegistryListState,
  remainingFrom,
  reserveErrorOrder,
  type ReserveFormValues,
} from '@/lib/registry';
import { createTokenStore, readRsvpResponse, type RsvpSendResult, sendWithRetry, tokenKey } from '@/lib/rsvp';
import { cancelSchema, registryDetails, registryMineSchema, reserveSchema } from '@/lib/server/public-registry';
import type { PublicCelebration, PublicRegistryItem } from '@/lib/types';
import { Invitation } from '@/templates';

const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345';
const RESPONSE_TOKEN = 'ZYXWVUTSRQPONMLKJIHGFEDCBA_-9876';
const MANAGE = 'mAnAgE_tOkEn-0123456789abcdefghijklmnopq';
const KEY = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

function blockedStorage(): Storage {
  const fail = () => {
    throw new Error('SecurityError');
  };
  return { length: 0, clear: fail, getItem: fail, key: fail, removeItem: fail, setItem: fail } as unknown as Storage;
}

function values(patch: Partial<ReserveFormValues> = {}): ReserveFormValues {
  return { ...emptyReserveValues(), ...patch };
}

describe('rupees and paise', () => {
  it('groups digits the Indian way', () => {
    expect(groupIndian('0')).toBe('0');
    expect(groupIndian('999')).toBe('999');
    expect(groupIndian('1000')).toBe('1,000');
    expect(groupIndian('125000')).toBe('1,25,000');
    expect(groupIndian('1250000')).toBe('12,50,000');
    expect(groupIndian('10000000')).toBe('1,00,00,000');
  });

  it('formats paise as ₹ with paise only when there are some', () => {
    expect(formatRupees(0)).toBe('₹0');
    expect(formatRupees(250000)).toBe('₹2,500');
    expect(formatRupees(12500000)).toBe('₹1,25,000');
    expect(formatRupees(49950)).toBe('₹499.50');
    expect(formatRupees(105)).toBe('₹1.05');
    expect(formatRupees(MAX_PAISE)).toBe('₹1,00,00,000');
  });

  it('reads what people type in rupees into whole paise', () => {
    expect(rupeesToPaise('')).toEqual({ ok: true, paise: null });
    expect(rupeesToPaise('   ')).toEqual({ ok: true, paise: null });
    expect(rupeesToPaise('2500')).toEqual({ ok: true, paise: 250000 });
    expect(rupeesToPaise('2,500')).toEqual({ ok: true, paise: 250000 });
    expect(rupeesToPaise('1,25,000')).toEqual({ ok: true, paise: 12500000 });
    expect(rupeesToPaise('₹ 499.5')).toEqual({ ok: true, paise: 49950 });
    expect(rupeesToPaise('Rs. 499.50')).toEqual({ ok: true, paise: 49950 });
    expect(rupeesToPaise('INR 10')).toEqual({ ok: true, paise: 1000 });
    expect(rupeesToPaise('0.07')).toEqual({ ok: true, paise: 7 });
    expect(rupeesToPaise('.5')).toEqual({ ok: true, paise: 50 });
    // No floating point drift: 1.15 is 115 paise, not 114.99…
    expect(rupeesToPaise('1.15')).toEqual({ ok: true, paise: 115 });
    expect(rupeesToPaise('10000000')).toEqual({ ok: true, paise: MAX_PAISE });
  });

  it('refuses negatives, extra decimals, words and anything over ₹1 crore', () => {
    for (const bad of ['-5', '2.505', 'abc', '12a', '1.2.3', '.']) {
      expect(rupeesToPaise(bad).ok, bad).toBe(false);
    }
    const tooBig = rupeesToPaise('10000000.01');
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) expect(tooBig.error).toContain('₹1,00,00,000');
    expect(rupeesToPaise('99999999999').ok).toBe(false);
  });

  it('turns paise back into an edit field value that reads the same', () => {
    expect(paiseToRupeesInput(null)).toBe('');
    expect(paiseToRupeesInput(250000)).toBe('2500');
    expect(paiseToRupeesInput(49950)).toBe('499.50');
    for (const p of [0, 7, 49950, 250000, MAX_PAISE]) {
      expect(rupeesToPaise(paiseToRupeesInput(p))).toEqual({ ok: true, paise: p });
    }
  });
});

describe('showing registry items', () => {
  const item = (patch: Partial<PublicRegistryItem> = {}): PublicRegistryItem => ({
    id: 'i1',
    name: 'Pressure cooker',
    description: null,
    imageUrl: null,
    productUrl: null,
    pricePaise: 250000,
    quantityRequired: 4,
    remaining: 2,
    status: 'available',
    ...patch,
  });

  it('says how many are still needed, or Reserved', () => {
    expect(availabilityLabel(item())).toBe('2 of 4 still needed');
    expect(availabilityLabel(item({ quantityRequired: 1, remaining: 1 }))).toBe('Still needed');
    expect(availabilityLabel(item({ remaining: 0, status: 'fully_reserved' }))).toBe('Reserved');
    expect(availabilityLabel(item({ remaining: 0 }))).toBe('Reserved');
  });

  it('caps a guest at what is left and 5 of one item, less what they hold', () => {
    expect(maxReservable(1)).toBe(1);
    expect(maxReservable(3)).toBe(3);
    expect(maxReservable(20)).toBe(5);
    expect(maxReservable(20, 3)).toBe(2);
    expect(maxReservable(20, 5)).toBe(0);
    expect(maxReservable(0)).toBe(0);
  });

  it('accepts only https links', () => {
    expect(isHttpsUrl('https://shop.example/p/1')).toBe(true);
    expect(isHttpsUrl('http://shop.example/p/1')).toBe(false);
    expect(isHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpsUrl('data:image/png;base64,AAAA')).toBe(false);
    expect(isHttpsUrl('https://user:pass@shop.example/')).toBe(false);
    expect(isHttpsUrl('shop.example')).toBe(false);
    expect(isHttpsUrl(null)).toBe(false);
  });

  it('normalizes the public list: drops bad entries, keeps links https only, never trusts counts blindly', () => {
    const items = normalizePublicItems({
      items: [
        { id: 'a', name: 'Kettle', quantityRequired: 2, remaining: 5, imageUrl: 'javascript:x', productUrl: 'https://s.example/k', pricePaise: 99900, status: 'available' },
        { id: 'b', name: 'Towels', quantityRequired: 1, remaining: 0, imageUrl: 'https://img.example/t.jpg', status: 'available' },
        { name: 'No id' },
        null,
      ],
    });
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ id: 'a', remaining: 2, imageUrl: null, productUrl: 'https://s.example/k', pricePaise: 99900, status: 'available' });
    expect(items[1]).toMatchObject({ id: 'b', status: 'fully_reserved', imageUrl: 'https://img.example/t.jpg', pricePaise: null });
    expect(normalizePublicItems(null)).toEqual([]);
  });

  it('never carries names or per-person counts (D6)', () => {
    const [one] = normalizePublicItems({ items: [{ id: 'a', name: 'Kettle', quantityRequired: 2, remaining: 1, reservedBy: ['Rohan'], guests: [{ name: 'Rohan' }] }] });
    expect(Object.keys(one).sort()).toEqual(
      ['description', 'id', 'imageUrl', 'name', 'pricePaise', 'productUrl', 'quantityRequired', 'remaining', 'status'].sort(),
    );
  });
});

describe('the live list states', () => {
  const items = normalizePublicItems({ items: [{ id: 'a', name: 'Kettle', quantityRequired: 1, remaining: 1 }] });

  it('starts loading, then shows items, or empty', () => {
    expect(listView(initialListState)).toBe('loading');
    const ready = registryListReducer(initialListState, { type: 'loaded', items });
    expect(listView(ready)).toBe('list');
    expect(listView(registryListReducer(initialListState, { type: 'loaded', items: [] }))).toBe('empty');
  });

  it('shows an error when the first load fails, and loading again on retry', () => {
    const failed = registryListReducer(initialListState, { type: 'failed', message: WAKING_UP });
    expect(listView(failed)).toBe('error');
    expect(failed.error).toBe(WAKING_UP);
    const retrying = registryListReducer(failed, { type: 'load' });
    expect(listView(retrying)).toBe('loading');
    expect(retrying.error).toBeNull();
  });

  it('keeps the items on screen while refreshing and after a failed refresh', () => {
    const ready = registryListReducer(initialListState, { type: 'loaded', items });
    const refreshing: RegistryListState = registryListReducer(ready, { type: 'load' });
    expect(refreshing.refreshing).toBe(true);
    expect(listView(refreshing)).toBe('list');
    const stale = registryListReducer(refreshing, { type: 'failed', message: 'x' });
    expect(listView(stale)).toBe('list');
    expect(stale.items).toHaveLength(1);
    expect(stale.error).toBe('x');
    expect(stale.refreshing).toBe(false);
  });
});

describe('the "I’ll get this" form', () => {
  it('needs a name and a phone or email on the public page', () => {
    const res = checkReserve(values(), { personal: false, maxQuantity: 1 });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.name).toBeTruthy();
      expect(res.errors.contact).toBeTruthy();
      expect(reserveErrorOrder(res.errors)).toEqual(['name', 'contact']);
    }
    expect(checkReserve(values({ name: 'Meera', email: 'meera@example' }), { personal: false, maxQuantity: 1 }).ok).toBe(false);
    expect(checkReserve(values({ name: 'Meera', phone: '98200 12345' }), { personal: false, maxQuantity: 1 })).toEqual({ ok: true, quantity: 1 });
  });

  it('asks nothing about who you are on a personal link', () => {
    expect(checkReserve(values(), { personal: true, maxQuantity: 3 })).toEqual({ ok: true, quantity: 1 });
  });

  it('keeps the quantity within what is left and 5 each', () => {
    const who = { name: 'Meera', phone: '9820012345' };
    expect(checkReserve(values({ ...who, quantity: '3' }), { personal: false, maxQuantity: 2 }).ok).toBe(false);
    expect(checkReserve(values({ ...who, quantity: '5' }), { personal: false, maxQuantity: 9 })).toEqual({ ok: true, quantity: 5 });
    expect(checkReserve(values({ ...who, quantity: '6' }), { personal: false, maxQuantity: 9 }).ok).toBe(false);
    const none = checkReserve(values(who), { personal: false, maxQuantity: 0 });
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.errors.quantity).toMatch(/none left/);
  });

  it('limits the note to 300 characters', () => {
    const res = checkReserve(values({ note: 'x'.repeat(301) }), { personal: true, maxQuantity: 1 });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.note).toContain('300');
  });

  it('carries name and contact over from an earlier reservation on the page', () => {
    expect(emptyReserveValues({ name: 'Meera', phone: '9820012345' })).toMatchObject({ name: 'Meera', phone: '9820012345', quantity: '1', note: '' });
  });

  it('builds the public body with the shared response token and the honeypot', () => {
    const body = buildReserveBody(values({ name: ' Meera ', phone: ' 98200 12345 ', email: ' Meera@Example.com ', note: ' For your new home ' }), 2, {
      slug: 'aanya-kabir',
      itemId: 'item1',
      idempotencyKey: KEY,
      responseToken: RESPONSE_TOKEN,
    });
    expect(body).toEqual({
      slug: 'aanya-kabir',
      itemId: 'item1',
      quantity: 2,
      idempotencyKey: KEY,
      note: 'For your new home',
      name: 'Meera',
      phone: '98200 12345',
      email: 'meera@example.com',
      responseToken: RESPONSE_TOKEN,
      website: '',
    });
    expect(reserveSchema.safeParse(body).success).toBe(true);
  });

  it('builds the personal body with the token and nothing about the guest', () => {
    const body = buildReserveBody(values({ name: 'ignored', phone: '123456' }), 1, {
      slug: 'aanya-kabir',
      itemId: 'item1',
      idempotencyKey: KEY,
      personalToken: TOKEN,
      responseToken: RESPONSE_TOKEN,
    });
    expect(body).toEqual({ slug: 'aanya-kabir', itemId: 'item1', quantity: 1, idempotencyKey: KEY, token: TOKEN });
    expect(reserveSchema.safeParse(body).success).toBe(true);
  });

  it('drops a malformed response token instead of sending it', () => {
    const body = buildReserveBody(values({ name: 'M', phone: '123456' }), 1, { slug: 's', itemId: 'i', idempotencyKey: KEY, responseToken: 'short' });
    expect(body.responseToken).toBeUndefined();
  });
});

describe('idempotency', () => {
  it('makes v4 UUIDs, with or without crypto.randomUUID', () => {
    expect(newIdempotencyKey()).toMatch(IDEMPOTENCY_KEY_PATTERN);
    const noRandomUUID = { getRandomValues: <T extends ArrayBufferView | null>(a: T) => crypto.getRandomValues(a as unknown as Uint8Array) as unknown as T };
    const key = newIdempotencyKey(noRandomUUID as Pick<Crypto, 'getRandomValues'>);
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newIdempotencyKey()).not.toBe(newIdempotencyKey());
  });

  it('the single retry resends the very same body, with the same key', async () => {
    const body = buildReserveBody(values({ name: 'Meera', phone: '9820012345' }), 1, { slug: 's', itemId: 'i', idempotencyKey: KEY });
    const sent: string[] = [];
    let calls = 0;
    const res = await sendWithRetry(async (): Promise<RsvpSendResult<{ ok: true }>> => {
      sent.push(JSON.stringify(body));
      calls += 1;
      if (calls === 1) throw new TypeError('Failed to fetch');
      return { ok: true, data: { ok: true } };
    });
    expect(res.ok).toBe(true);
    expect(sent).toHaveLength(2);
    expect(JSON.parse(sent[0]).idempotencyKey).toBe(KEY);
    expect(sent[0]).toBe(sent[1]);
  });

  it('retries once at most, and not after a clear answer like 409', async () => {
    let calls = 0;
    const conflict = await sendWithRetry(async () => {
      calls += 1;
      return { ok: false as const, status: 409, error: { code: 'not_enough_left', message: '', details: { remaining: 1 } } };
    });
    expect(calls).toBe(1);
    expect(conflict.ok).toBe(false);
    calls = 0;
    await sendWithRetry(async () => {
      calls += 1;
      return { ok: false as const, status: 503, error: { code: 'network_unavailable', message: '' } };
    });
    expect(calls).toBe(2);
  });

  it('keeps the key after a lost answer and makes a new one after a clear answer', () => {
    expect(keepKeyAfter({ ok: false, status: 0, error: { code: 'network_error', message: '' } })).toBe(true);
    expect(keepKeyAfter({ ok: false, status: 503, error: { code: 'network_unavailable', message: '' } })).toBe(true);
    expect(keepKeyAfter({ ok: false, status: 500, error: { code: 'internal', message: '' } })).toBe(true);
    expect(keepKeyAfter({ ok: false, status: 409, error: { code: 'not_enough_left', message: '' } })).toBe(false);
    expect(keepKeyAfter({ ok: false, status: 400, error: { code: 'validation_failed', message: '' } })).toBe(false);
    expect(keepKeyAfter({ ok: true, data: null })).toBe(false);
  });

  it('reads the repeat answer (200, manageToken null) like the first', async () => {
    const res = await readRsvpResponse(
      new Response(JSON.stringify({ ok: true, data: { reservation: { id: 'r1', itemId: 'i', itemName: 'Kettle', quantity: 1, status: 'active' }, manageToken: null } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    expect(res.ok && (res.data as { manageToken: unknown }).manageToken).toBeNull();
  });
});

describe('registry error mapping', () => {
  it('says how many are left after someone else got there first', () => {
    expect(registryErrorMessage({ code: 'not_enough_left', details: { remaining: 2 } }, 409, 'reserve')).toBe('Someone just reserved this. 2 left.');
    expect(registryErrorMessage({ code: 'not_enough_left', details: { remaining: 0 } }, 409, 'reserve')).toBe('Someone just reserved the last one.');
    expect(registryErrorMessage({ code: 'not_enough_left' }, 409, 'reserve')).toMatch(/Someone just reserved this/);
    expect(remainingFrom({ remaining: 3 })).toBe(3);
    expect(remainingFrom({ remaining: -1 })).toBeNull();
    expect(remainingFrom('x')).toBeNull();
  });

  it('maps the rest to plain words, never raw server messages', () => {
    expect(registryErrorMessage({ code: 'network_unavailable' }, 503, 'list')).toBe(WAKING_UP);
    expect(registryErrorMessage({ code: 'rate_limited' }, 429, 'reserve')).toMatch(/wait a few minutes/);
    expect(registryErrorMessage({ code: 'limit_reached', details: { maxPerGuest: 5, alreadyReserved: 4 } }, 409, 'reserve')).toBe(
      'You can reserve up to 5 of one gift, and you already have 4.',
    );
    expect(registryErrorMessage({ code: 'limit_reached', details: { maxPerGuest: 5, alreadyReserved: 0 } }, 409, 'reserve')).toBe(
      'You can reserve up to 5 of one gift.',
    );
    // No details: the site's guest list is full.
    expect(registryErrorMessage({ code: 'limit_reached' }, 409, 'reserve')).toMatch(/guest list is full/);
    expect(registryErrorMessage({ code: 'reservation_not_active', details: { status: 'delivered' } }, 409, 'cancel')).toMatch(/delivered/);
    expect(registryErrorMessage({ code: 'reservation_not_active', details: { status: 'cancelled' } }, 409, 'cancel')).toMatch(/already cancelled/);
    expect(registryErrorMessage({ code: 'validation_failed', details: [{ path: '/name' }, { path: '/phone' }] }, 400, 'reserve')).toMatch(/phone number or an email/);
    expect(registryErrorMessage({ code: 'not_found' }, 404, 'reserve', { personal: true })).toMatch(/invitation link/);
    expect(registryErrorMessage({ code: 'not_found' }, 404, 'reserve')).toMatch(/isn’t on the list/);
    expect(registryErrorMessage({ code: 'not_found' }, 404, 'cancel')).toMatch(/already cancelled/);
    expect(registryErrorMessage({ code: 'conflict' }, 409, 'cancel')).toMatch(/at the same time/);
    expect(registryErrorMessage({ code: 'validation_failed', details: [{ path: 'quantity' }] }, 400, 'reserve')).toMatch(/how many/);
    expect(registryErrorMessage({ code: 'validation_failed', details: [{ path: 'email' }] }, 400, 'reserve')).toMatch(/email/);
    expect(registryErrorMessage({ code: 'weird_new_code' }, 500, 'reserve')).toMatch(/on our side/);
    expect(registryErrorMessage({ code: 'weird_new_code' }, 418, 'reserve')).toBe('Something went wrong. Please try again.');
  });

  it('passes only safe details back to the browser', () => {
    expect(registryDetails('not_enough_left', { remaining: 1, guests: ['Rohan'] })).toEqual({ remaining: 1 });
    expect(registryDetails('not_enough_left', {})).toBeUndefined();
    expect(registryDetails('validation_failed', [{ path: ['quantity'], message: 'secret' }])).toEqual([{ path: 'quantity' }]);
    expect(registryDetails('conflict', { anything: true })).toBeUndefined();
    expect(registryDetails('limit_reached', { maxPerGuest: 5, alreadyReserved: 2, guestId: 'g' })).toEqual({ maxPerGuest: 5, alreadyReserved: 2 });
    expect(registryDetails('limit_reached', undefined)).toBeUndefined();
    expect(registryDetails('reservation_not_active', { status: 'delivered', other: 1 })).toEqual({ status: 'delivered' });
  });
});

describe('tokens in this browser', () => {
  const entry = { token: MANAGE, reservationId: 'r1', itemId: 'i1', itemName: 'Kettle', quantity: 1 };

  it('keeps manage tokens per site in localStorage', () => {
    const storage = memoryStorage();
    const store = createManageTokenStore(() => storage);
    store.add('aanya-kabir', entry);
    store.add('aanya-kabir', { ...entry, token: `${MANAGE}x`, reservationId: 'r2' });
    expect(store.list('aanya-kabir').map((x) => x.reservationId)).toEqual(['r1', 'r2']);
    expect(store.list('other-site')).toEqual([]);
    expect(JSON.parse(storage.getItem(manageKey('aanya-kabir'))!)).toHaveLength(2);
    store.remove('aanya-kabir', MANAGE);
    expect(store.list('aanya-kabir').map((x) => x.reservationId)).toEqual(['r2']);
    store.remove('aanya-kabir', `${MANAGE}x`);
    expect(storage.getItem(manageKey('aanya-kabir'))).toBeNull();
  });

  it('forgets reservations "mine" no longer lists, but only the ones it was asked about', () => {
    const storage = memoryStorage();
    const store = createManageTokenStore(() => storage);
    store.add('s', entry);
    store.add('s', { ...entry, token: `${MANAGE}y`, reservationId: 'r2' });
    store.keepOnly('s', ['r2'], [MANAGE]);
    expect(store.list('s').map((x) => x.reservationId)).toEqual(['r2']);
    store.keepOnly('s', [], [MANAGE]);
    expect(store.list('s').map((x) => x.reservationId)).toEqual(['r2']);
  });

  it('ignores junk in storage and malformed tokens', () => {
    const storage = memoryStorage();
    storage.setItem(manageKey('s'), '{not json');
    const store = createManageTokenStore(() => storage);
    expect(store.list('s')).toEqual([]);
    storage.setItem(manageKey('s'), JSON.stringify([{ token: 'bad token!', reservationId: 'r', itemId: 'i' }, entry]));
    expect(store.list('s')).toHaveLength(1);
    store.add('s', { ...entry, token: 'no' });
    expect(store.list('s')).toHaveLength(1);
  });

  it('never throws when storage is blocked or missing', () => {
    for (const store of [createManageTokenStore(() => blockedStorage()), createManageTokenStore(() => null), createManageTokenStore(() => { throw new Error('denied'); })]) {
      expect(() => store.add('s', entry)).not.toThrow();
      expect(store.list('s')).toEqual([]);
      expect(() => store.remove('s', MANAGE)).not.toThrow();
      expect(() => store.keepOnly('s', [], [MANAGE])).not.toThrow();
    }
  });

  it('shares the RSVP response token, so the same guest is reused', () => {
    const storage = memoryStorage();
    createTokenStore(() => storage).set('aanya-kabir', RESPONSE_TOKEN);
    // The registry reads the very key the RSVP form writes.
    expect(storage.getItem(tokenKey('aanya-kabir'))).toBe(RESPONSE_TOKEN);
    const body = buildReserveBody(values({ name: 'M', phone: '123456' }), 1, {
      slug: 'aanya-kabir',
      itemId: 'i',
      idempotencyKey: KEY,
      responseToken: createTokenStore(() => storage).get('aanya-kabir'),
    });
    expect(body.responseToken).toBe(RESPONSE_TOKEN);
  });

  it('keeps the personal identity in sessionStorage, per site, never as a URL', () => {
    const session = memoryStorage();
    const store = createPersonalStore(() => session);
    store.set('aanya-kabir', { token: TOKEN, name: 'Rohan' });
    expect(store.get('aanya-kabir')).toEqual({ token: TOKEN, name: 'Rohan' });
    expect(store.get('other')).toBeNull();
    expect(session.getItem(personalKey('aanya-kabir'))).toContain(TOKEN);
    store.set('x', { token: 'not-a-token', name: 'N' });
    expect(store.get('x')).toBeNull();
    session.setItem(personalKey('y'), 'garbage');
    expect(store.get('y')).toBeNull();
    store.clear('aanya-kabir');
    expect(store.get('aanya-kabir')).toBeNull();
    const blocked = createPersonalStore(() => blockedStorage());
    expect(() => blocked.set('s', { token: TOKEN, name: 'R' })).not.toThrow();
    expect(blocked.get('s')).toBeNull();
  });

  it('builds the "mine" query only on the server, with valid tokens only', () => {
    const q = new URLSearchParams(mineQuery({ slug: 's', manageTokens: [MANAGE, 'bad!'], token: TOKEN, responseToken: 'short' }));
    expect(q.get('slug')).toBe('s');
    expect(q.get('manageTokens')).toBe(MANAGE);
    expect(q.get('token')).toBe(TOKEN);
    expect(q.has('responseToken')).toBe(false);
    expect(registryMineSchema.safeParse({ slug: 's', manageTokens: [MANAGE], responseToken: RESPONSE_TOKEN }).success).toBe(true);
    expect(registryMineSchema.safeParse({ slug: 's', manageTokens: ['x'] }).success).toBe(false);
    expect(cancelSchema.safeParse({ manageToken: MANAGE }).success).toBe(true);
    expect(cancelSchema.safeParse({ manageToken: MANAGE, extra: 1 }).success).toBe(false);
  });

  it('reads "mine" in any wrapper and keeps only active reservations', () => {
    const mine = normalizeMine({
      reservations: [
        { id: 'r1', itemId: 'i1', itemName: 'Kettle', quantity: 2, status: 'active' },
        { reservation: { id: 'r2', itemId: 'i2', quantity: 1, status: 'active' }, item: { name: 'Towels' } },
        { id: 'r3', itemId: 'i1', itemName: 'Kettle', quantity: 1, status: 'cancelled' },
        { nope: true },
      ],
    });
    expect(mine.map((r) => [r.id, r.itemName, r.quantity])).toEqual([
      ['r1', 'Kettle', 2],
      ['r2', 'Towels', 1],
    ]);
    expect(normalizeMine([{ id: 'r1', itemId: 'i1', quantity: 1 }])).toHaveLength(1);
    expect(normalizeMine(null)).toEqual([]);
    expect(mineByItem(mine)).toEqual({ i1: 2, i2: 1 });
  });
});

describe('the registry in the InvitationView and the template', () => {
  const celebration: PublicCelebration = {
    slug: 'aanya-kabir',
    title: 'Aanya & Kabir',
    partnerNames: { a: 'Aanya', b: 'Kabir' },
    story: null,
    templateId: 'classic',
    templateSettings: {},
    presence: { enabled: false, message: null },
    gifts: { money: false, physical: true },
    timeZone: 'Asia/Kolkata',
    publishedAt: '2026-12-01T00:00:00Z',
  };

  it('has no registry when the couple hasn’t turned it on', () => {
    const view = buildInvitationView({ celebration: { ...celebration, gifts: { money: true, physical: false } }, events: [], siteUrl: 'https://risaina.app', mode: 'site' });
    expect(view.registry).toBeNull();
    const html = renderToStaticMarkup(createElement(Invitation, { view }));
    expect(html).not.toContain('Gift registry');
  });

  it('links to the registry from the site page, without any token', () => {
    const view = buildInvitationView({ celebration, events: [], siteUrl: 'https://risaina.app', mode: 'site' });
    expect(view.registry).toMatchObject({ kind: 'public', path: '/aanya-kabir/registry', token: null });
    const html = renderToStaticMarkup(createElement(Invitation, { view }));
    expect(html).toContain('Gift registry');
    expect(html).toContain('href="/aanya-kabir/registry"');
  });

  it('the personal page’s link carries the identity only in memory, never in its href', () => {
    const view = buildInvitationView({
      celebration,
      events: [],
      siteUrl: 'https://risaina.app',
      mode: 'personal',
      guest: { name: 'Rohan', household: null, partySizeMax: 2 },
      token: TOKEN,
    });
    expect(view.registry).toMatchObject({ kind: 'personal', guestName: 'Rohan', token: TOKEN, path: '/aanya-kabir/registry' });
    const html = renderToStaticMarkup(createElement(Invitation, { view }));
    expect(html).toContain('href="/aanya-kabir/registry"');
    expect(html).not.toContain(TOKEN);
  });

  it('a preview shows the link but leads nowhere and holds no token', () => {
    const view = buildInvitationView({ celebration, events: [], siteUrl: 'https://risaina.app', mode: 'site', preview: true });
    expect(view.registry?.preview).toBe(true);
    const html = renderToStaticMarkup(createElement(Invitation, { view, embedded: true }));
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toContain('href="/aanya-kabir/registry"');
    expect(html).toContain('once your site is published');
  });

  it('renders the registry page in the template: heading, live region and a loading state, no RSVP', () => {
    const view = buildInvitationView({ celebration, events: [], siteUrl: 'https://risaina.app', mode: 'registry' });
    expect(view.rsvp).toBeNull();
    expect(view.share).toBeNull();
    const html = renderToStaticMarkup(createElement(Invitation, { view }));
    expect(html).toContain('<h2');
    expect(html).toContain('Gift registry');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Loading the gift list…');
    expect(html).toContain('Back to the invitation');
    expect(html).not.toContain('Will you join us?');
  });
});
