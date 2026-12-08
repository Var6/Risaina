import { describe, expect, it } from 'vitest';
import { patchFrom, valuesOf } from '@/components/dashboard/settings-diff';
import { WAKING_UP } from '@/lib/errors';
import {
  activeReservationsFrom,
  applyOrder,
  applyReservationChange,
  checkItemForm,
  emptyItemValues,
  guestLines,
  isItemFull,
  type ItemFormValues,
  itemPatchFrom,
  itemProgress,
  itemValues,
  moveId,
  normalizeReservationPage,
  normalizeSummary,
  previewImageUrl,
  registryAdminErrorMessage,
  reservedFrom,
  sortItems,
  summarize,
} from '@/lib/registry-admin';
import type { Celebration, RegistryItem } from '@/lib/types';

function item(patch: Partial<RegistryItem> = {}): RegistryItem {
  return {
    id: 'a'.repeat(24),
    celebrationId: 'c'.repeat(24),
    name: 'Pressure cooker',
    description: null,
    imageUrl: null,
    productUrl: null,
    pricePaise: 250000,
    quantityRequired: 4,
    quantityReserved: 2,
    quantityDelivered: 0,
    status: 'available',
    order: 0,
    version: 3,
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    ...patch,
  };
}

function form(patch: Partial<ItemFormValues> = {}): ItemFormValues {
  return { ...emptyItemValues(), name: 'Dinner set', ...patch };
}

describe('the gift form', () => {
  it('needs a name, and shapes the body with the price in paise', () => {
    const empty = checkItemForm(emptyItemValues());
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.errors.name).toBeTruthy();

    const res = checkItemForm(
      form({
        name: '  Dinner set ',
        price: '₹4,999.50',
        quantity: '2',
        imageUrl: ' https://img.example/d.jpg ',
        productUrl: 'https://shop.example/d',
        description: ' Blue, please ',
      }),
    );
    expect(res).toEqual({
      ok: true,
      body: {
        name: 'Dinner set',
        description: 'Blue, please',
        imageUrl: 'https://img.example/d.jpg',
        productUrl: 'https://shop.example/d',
        pricePaise: 499950,
        quantityRequired: 2,
        status: 'available',
      },
    });
  });

  it('allows no price, no picture and no shop link', () => {
    const res = checkItemForm(form());
    expect(res.ok && res.body).toMatchObject({ pricePaise: null, imageUrl: null, productUrl: null, description: null, quantityRequired: 1 });
  });

  it('refuses a bad price, quantity outside 1–100, and links that aren’t https', () => {
    const res = checkItemForm(form({ price: '12.345', quantity: '101', imageUrl: 'http://img.example/x.jpg', productUrl: 'shop.example/x' }));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.price).toMatch(/rupees/);
      expect(res.errors.quantity).toMatch(/1 to 100/);
      expect(res.errors.imageUrl).toMatch(/https:\/\/ version/);
      expect(res.errors.productUrl).toMatch(/starting with https/);
    }
    for (const quantity of ['0', '1.5', '', 'two']) {
      expect(checkItemForm(form({ quantity })).ok, quantity).toBe(false);
    }
    expect(checkItemForm(form({ price: '10000001' })).ok).toBe(false);
    expect(checkItemForm(form({ name: 'x'.repeat(121) })).ok).toBe(false);
    expect(checkItemForm(form({ description: 'x'.repeat(1001) })).ok).toBe(false);
  });

  it('won’t go below what guests have already reserved', () => {
    const res = checkItemForm(form({ quantity: '1' }), { reserved: 3 });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.quantity).toBe('Guests have already reserved 3, so you need at least 3.');
    expect(checkItemForm(form({ quantity: '3' }), { reserved: 3 }).ok).toBe(true);
  });

  it('hides from guests when asked', () => {
    const res = checkItemForm(form({ hidden: true }));
    expect(res.ok && res.body.status).toBe('hidden');
  });

  it('edits an item in rupees and sends only what changed', () => {
    const existing = item({ pricePaise: 49950, imageUrl: 'https://img.example/c.jpg' });
    const values = itemValues(existing);
    expect(values).toMatchObject({ price: '499.50', quantity: '4', imageUrl: 'https://img.example/c.jpg', hidden: false });
    const same = checkItemForm(values, { reserved: existing.quantityReserved });
    expect(same.ok && itemPatchFrom(same.body, existing)).toEqual({});
    const changed = checkItemForm({ ...values, price: '600', hidden: true, imageUrl: '' });
    expect(changed.ok && itemPatchFrom(changed.body, existing)).toEqual({ pricePaise: 60000, status: 'hidden', imageUrl: null });
  });

  it('previews only a valid https picture link', () => {
    expect(previewImageUrl(' https://img.example/a.png ')).toBe('https://img.example/a.png');
    expect(previewImageUrl('http://img.example/a.png')).toBeNull();
    expect(previewImageUrl('javascript:alert(1)')).toBeNull();
    expect(previewImageUrl('')).toBeNull();
  });
});

describe('the gift list', () => {
  const a = item({ id: '1'.repeat(24), name: 'A', order: 0 });
  const b = item({ id: '2'.repeat(24), name: 'B', order: 1, quantityRequired: 1, quantityReserved: 1, quantityDelivered: 1 });
  const c = item({ id: '3'.repeat(24), name: 'C', order: 2, quantityRequired: 10, quantityReserved: 0, status: 'hidden' });

  it('moves an item up or down, and not past either end', () => {
    const ids = [a.id, b.id, c.id];
    expect(moveId(ids, b.id, -1)).toEqual([b.id, a.id, c.id]);
    expect(moveId(ids, b.id, 1)).toEqual([a.id, c.id, b.id]);
    expect(moveId(ids, a.id, -1)).toBeNull();
    expect(moveId(ids, c.id, 1)).toBeNull();
    expect(moveId(ids, 'missing', 1)).toBeNull();
  });

  it('applies a new order and keeps the list sorted by it', () => {
    const next = applyOrder([a, b, c], [c.id, a.id, b.id]);
    expect(next.map((x) => [x.name, x.order])).toEqual([
      ['C', 0],
      ['A', 1],
      ['B', 2],
    ]);
    expect(sortItems([c, a, b]).map((x) => x.name)).toEqual(['A', 'B', 'C']);
  });

  it('adds up the totals, hidden gifts included', () => {
    expect(summarize([a, b, c])).toEqual({ items: 3, totalRequired: 15, totalReserved: 3, totalDelivered: 1, fullyReserved: 1 });
    expect(summarize([])).toEqual({ items: 0, totalRequired: 0, totalReserved: 0, totalDelivered: 0, fullyReserved: 0 });
    expect(normalizeSummary({ items: 3, totalRequired: 15, totalReserved: 3, totalDelivered: 1, fullyReserved: 1 })).toEqual(summarize([a, b, c]));
    expect(normalizeSummary({ items: 3, totalRequired: 15, totalReserved: 3, totalDelivered: 1 })).not.toHaveProperty('fullyReserved');
    expect(normalizeSummary({ summary: { items: 1, totalRequired: 2, totalReserved: 0, totalDelivered: 0 } })?.items).toBe(1);
    expect(normalizeSummary({ items: 1 })).toBeNull();
    expect(normalizeSummary(null)).toBeNull();
  });

  it('trusts the API’s fullyReserved when it sends one', () => {
    expect(isItemFull(b)).toBe(true);
    expect(isItemFull(a)).toBe(false);
    expect(isItemFull({ ...a, fullyReserved: true })).toBe(true);
  });

  it('describes progress per item', () => {
    expect(itemProgress(a)).toBe('2 of 4 reserved');
    expect(itemProgress(b)).toBe('1 of 1 reserved · 1 delivered');
  });

  it('moves the counters like the server when a reservation changes', () => {
    expect(applyReservationChange(a, { quantity: 2, status: 'active' }, 'cancelled')).toMatchObject({ quantityReserved: 0, remaining: 4, fullyReserved: false });
    const delivered = applyReservationChange(a, { quantity: 2, status: 'active' }, 'delivered');
    expect([delivered.quantityReserved, delivered.quantityDelivered]).toEqual([2, 2]);
    expect(applyReservationChange(a, { quantity: 2, status: 'cancelled' }, 'cancelled')).toBe(a);
  });

  it('shows a guest’s name, family and contact for the couple', () => {
    expect(guestLines({ id: 'g', name: 'Rohan', household: 'Sharma family', phone: '98200 12345', email: 'r@example.com' })).toEqual({
      name: 'Rohan · Sharma family',
      contact: '98200 12345 · r@example.com',
    });
    expect(guestLines({ id: 'g', name: 'Meera', household: null, phone: null, email: null })).toEqual({ name: 'Meera', contact: null });
    expect(guestLines(null).name).toMatch(/removed/);
  });

  it('reads the reservations page safely', () => {
    const page = normalizeReservationPage({
      items: [{ reservation: { id: 'r1' }, item: { id: 'i', name: 'A' }, guest: null }, { nope: 1 }],
      nextCursor: 'abc',
    });
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBe('abc');
    expect(normalizeReservationPage(null)).toEqual({ items: [], nextCursor: null });
  });
});

describe('Registry tab errors', () => {
  it('turns below_reserved and has_reservations into plain words', () => {
    expect(registryAdminErrorMessage({ code: 'below_reserved', details: { quantityReserved: 2 } }, 409, 'update')).toBe(
      'Guests have already reserved 2, so you need at least 2.',
    );
    expect(registryAdminErrorMessage({ code: 'below_reserved' }, 409, 'update')).toMatch(/already reserved more/);
    expect(registryAdminErrorMessage({ code: 'has_reservations', details: { activeReservations: 3 } }, 409, 'delete')).toBe(
      '3 guests have reserved this gift.',
    );
    expect(registryAdminErrorMessage({ code: 'has_reservations', details: { count: 1 } }, 409, 'delete')).toBe('A guest has reserved this gift.');
    expect(reservedFrom({ reserved: 4 })).toBe(4);
    expect(activeReservationsFrom({})).toBeNull();
  });

  it('maps the rest without raw server messages', () => {
    expect(registryAdminErrorMessage({ code: 'network_unavailable' }, 0, 'list')).toBe(WAKING_UP);
    expect(registryAdminErrorMessage({ code: 'version_conflict' }, 409, 'update')).toMatch(/partner \(or another tab\)/);
    expect(registryAdminErrorMessage({ code: 'limit_reached' }, 409, 'create')).toMatch(/300 gifts/);
    expect(registryAdminErrorMessage({ code: 'not_found' }, 404, 'update')).toMatch(/gift no longer exists/);
    expect(registryAdminErrorMessage({ code: 'not_found' }, 404, 'reservation')).toMatch(/reservation no longer exists/);
    expect(registryAdminErrorMessage({ code: 'reservation_not_active', details: { status: 'delivered' } }, 409, 'reservation')).toMatch(/already marked delivered/);
    expect(registryAdminErrorMessage({ code: 'has_reservations', details: { activeReservations: 2, activeQuantity: 3 } }, 409, 'delete')).toBe(
      '2 guests have reserved this gift.',
    );
    expect(registryAdminErrorMessage({ code: 'validation_failed', details: [{ path: 'imageUrl' }] }, 400, 'create')).toMatch(/picture link/);
    expect(registryAdminErrorMessage({ code: 'validation_failed', details: [{ path: 'pricePaise' }] }, 400, 'create')).toMatch(/₹1,00,00,000/);
  });
});

describe('Settings no longer edits the registry switch', () => {
  it('never sends gifts from Settings, so neither the Registry nor the Money gifts tab’s choice is overwritten', () => {
    const celebration = {
      id: 'c1',
      slug: 'aanya-kabir',
      title: 'Aanya & Kabir',
      partnerNames: { a: 'Aanya', b: 'Kabir' },
      story: null,
      timeZone: 'Asia/Kolkata',
      presence: { enabled: false, message: null },
      gifts: { money: false, physical: true },
    } as unknown as Celebration;
    const base = valuesOf(celebration);
    expect('giftsPhysical' in base).toBe(false);
    expect('giftsMoney' in base).toBe(false);
    expect(patchFrom({ ...base, title: 'A & K' }, base)).toEqual({ title: 'A & K' });
  });
});
