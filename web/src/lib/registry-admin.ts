import { friendlyError, WAKING_UP } from './errors';
import { formatRupees, MAX_PAISE, paiseToRupeesInput, rupeesToPaise } from './money';
import { isHttpsUrl, REGISTRY_LIMITS } from './registry';
import type { ApiErrorBody, RegistryItem, RegistryItemStatus, RegistrySummary, Reservation, ReservationListItem } from './types';

/** Dashboard → Registry (stage 6): pure helpers for the couple's side of the gift registry. */

/** Reservations per page when an item's list is opened. */
export const RESERVATION_PAGE_SIZE = 50;

// --- the item form ----------------------------------------------------------------------------------

export interface ItemFormValues {
  name: string;
  description: string;
  /** Rupees, as typed ("2,500", "2499.50"); empty for no price. */
  price: string;
  quantity: string;
  imageUrl: string;
  productUrl: string;
  hidden: boolean;
}

export interface ItemBody {
  name: string;
  description: string | null;
  imageUrl: string | null;
  productUrl: string | null;
  pricePaise: number | null;
  quantityRequired: number;
  status: RegistryItemStatus;
}

export type ItemFieldErrors = Partial<Record<keyof ItemFormValues, string>>;

export const ITEM_FIELD_ORDER = ['name', 'price', 'quantity', 'imageUrl', 'productUrl', 'description'] as const;

export function emptyItemValues(): ItemFormValues {
  return { name: '', description: '', price: '', quantity: '1', imageUrl: '', productUrl: '', hidden: false };
}

export function itemValues(item: RegistryItem): ItemFormValues {
  return {
    name: item.name,
    description: item.description ?? '',
    price: paiseToRupeesInput(item.pricePaise),
    quantity: String(item.quantityRequired),
    imageUrl: item.imageUrl ?? '',
    productUrl: item.productUrl ?? '',
    hidden: item.status === 'hidden',
  };
}

const blank = (s: string) => (s.trim() ? s.trim() : null);

/** "https://…" check with a friendly word for the most common slip (a link copied without https://). */
function linkError(text: string, what: 'picture' | 'shop'): string | null {
  const value = text.trim();
  if (!value) return null;
  if (value.length > REGISTRY_LIMITS.url) return 'That link is too long.';
  if (/^http:\/\//i.test(value)) return 'Please use the https:// version of this link.';
  if (!isHttpsUrl(value)) {
    return what === 'picture'
      ? 'Paste the picture’s full address, starting with https://'
      : 'Paste the shop page’s full address, starting with https://';
  }
  return null;
}

/**
 * Checks the form like the API does and shapes the body: price in rupees → paise, links https only, quantity
 * 1–100 and never below what guests have already reserved (`reserved`, when editing).
 */
export function checkItemForm(
  values: ItemFormValues,
  options: { reserved?: number } = {},
): { ok: true; body: ItemBody } | { ok: false; errors: ItemFieldErrors } {
  const errors: ItemFieldErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = 'Please give the gift a name.';
  else if (name.length > REGISTRY_LIMITS.name) errors.name = `Use up to ${REGISTRY_LIMITS.name} characters.`;

  const description = values.description.trim();
  if (description.length > REGISTRY_LIMITS.description) errors.description = `Use up to ${REGISTRY_LIMITS.description} characters.`;

  const price = rupeesToPaise(values.price);
  if (!price.ok) errors.price = price.error;

  const reserved = Math.max(0, options.reserved ?? 0);
  const quantity = Number(values.quantity.trim());
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > REGISTRY_LIMITS.quantityRequired) {
    errors.quantity = `Choose a number from 1 to ${REGISTRY_LIMITS.quantityRequired}.`;
  } else if (quantity < reserved) {
    errors.quantity = belowReservedText(reserved);
  }

  const image = linkError(values.imageUrl, 'picture');
  if (image) errors.imageUrl = image;
  const shop = linkError(values.productUrl, 'shop');
  if (shop) errors.productUrl = shop;

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    body: {
      name,
      description: description || null,
      imageUrl: blank(values.imageUrl),
      productUrl: blank(values.productUrl),
      pricePaise: price.ok ? price.paise : null,
      quantityRequired: quantity,
      status: values.hidden ? 'hidden' : 'available',
    },
  };
}

/** Only what changed, for PATCH. */
export function itemPatchFrom(body: ItemBody, item: RegistryItem): Partial<ItemBody> {
  const patch: Partial<ItemBody> = {};
  if (body.name !== item.name) patch.name = body.name;
  if (body.description !== (item.description ?? null)) patch.description = body.description;
  if (body.imageUrl !== (item.imageUrl ?? null)) patch.imageUrl = body.imageUrl;
  if (body.productUrl !== (item.productUrl ?? null)) patch.productUrl = body.productUrl;
  if (body.pricePaise !== (item.pricePaise ?? null)) patch.pricePaise = body.pricePaise;
  if (body.quantityRequired !== item.quantityRequired) patch.quantityRequired = body.quantityRequired;
  if (body.status !== item.status) patch.status = body.status;
  return patch;
}

/** The image preview's address: shown only for a valid https link. */
export function previewImageUrl(text: string): string | null {
  const value = text.trim();
  return value && isHttpsUrl(value) ? value : null;
}

export function belowReservedText(reserved: number): string {
  return reserved === 1
    ? 'A guest has already reserved 1, so you need at least 1.'
    : `Guests have already reserved ${reserved}, so you need at least ${reserved}.`;
}

// --- the list ---------------------------------------------------------------------------------------

/** The items in the couple's order (also the money goals of stages 7–8). */
export function sortItems<T extends { order: number; createdAt: string; id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** The ids with one moved up (-1) or down (+1), or null when it can't move that way. */
export function moveId(ids: string[], id: string, direction: -1 | 1): string[] | null {
  const from = ids.indexOf(id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Applies a new order to the items (their `order` follows their place). */
export function applyOrder<T extends { id: string; order: number }>(items: T[], ids: string[]): T[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const ordered = ids.map((id) => byId.get(id)).filter((i): i is T => !!i);
  const rest = items.filter((i) => !ids.includes(i.id));
  return [...ordered, ...rest].map((item, order) => ({ ...item, order }));
}

/** The numbers at the top of the tab, worked out from the items (the same as GET …/registry/summary). */
export function summarize(items: RegistryItem[]): RegistrySummary {
  return items.reduce<RegistrySummary>(
    (s, i) => ({
      items: s.items + 1,
      totalRequired: s.totalRequired + i.quantityRequired,
      totalReserved: s.totalReserved + i.quantityReserved,
      totalDelivered: s.totalDelivered + i.quantityDelivered,
      fullyReserved: (s.fullyReserved ?? 0) + (isItemFull(i) ? 1 : 0),
    }),
    { items: 0, totalRequired: 0, totalReserved: 0, totalDelivered: 0, fullyReserved: 0 },
  );
}

/** The summary endpoint's answer, whatever wrapper it comes in; null when it doesn't look right. */
export function normalizeSummary(raw: unknown): RegistrySummary | null {
  const o = (raw && typeof raw === 'object' && 'summary' in raw ? (raw as { summary: unknown }).summary : raw) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const items = n(o.items) ?? (Array.isArray(o.items) ? o.items.length : null);
  const totalRequired = n(o.totalRequired);
  const totalReserved = n(o.totalReserved);
  const totalDelivered = n(o.totalDelivered);
  if (items === null || totalRequired === null || totalReserved === null || totalDelivered === null) return null;
  const fullyReserved = n(o.fullyReserved);
  return { items, totalRequired, totalReserved, totalDelivered, ...(fullyReserved === null ? {} : { fullyReserved }) };
}

/** Nothing left to reserve: the API's `fullyReserved` when it sends one, else worked out from the counts. */
export function isItemFull(item: Pick<RegistryItem, 'quantityRequired' | 'quantityReserved'> & { fullyReserved?: boolean }): boolean {
  return typeof item.fullyReserved === 'boolean' ? item.fullyReserved : item.quantityReserved >= item.quantityRequired;
}

/** "2 of 4 reserved · 1 delivered", for an item row. */
export function itemProgress(item: Pick<RegistryItem, 'quantityRequired' | 'quantityReserved' | 'quantityDelivered'>): string {
  const parts = [`${item.quantityReserved} of ${item.quantityRequired} reserved`];
  if (item.quantityDelivered > 0) parts.push(`${item.quantityDelivered} delivered`);
  return parts.join(' · ');
}

/** The item after a reservation changed status (the server does the same in one transaction). */
export function applyReservationChange(
  item: RegistryItem,
  reservation: Pick<Reservation, 'quantity' | 'status'>,
  next: 'delivered' | 'cancelled',
): RegistryItem {
  if (reservation.status === 'cancelled') return item;
  if (next === 'cancelled') {
    // Cancelling a delivered one isn't offered; an active one frees its units.
    if (reservation.status !== 'active') return item;
    const quantityReserved = Math.max(0, item.quantityReserved - reservation.quantity);
    const remaining = Math.max(0, item.quantityRequired - quantityReserved);
    return { ...item, quantityReserved, remaining, fullyReserved: remaining === 0 };
  }
  return reservation.status === 'active' ? { ...item, quantityDelivered: item.quantityDelivered + reservation.quantity } : item;
}

export const RESERVATION_STATUS_LABELS: Record<Reservation['status'], string> = {
  active: 'Reserved',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/** "Rohan Sharma · Sharma family", then "98200 12345 · rohan@example.com". */
export function guestLines(guest: ReservationListItem['guest']): { name: string; contact: string | null } {
  if (!guest) return { name: 'A guest who was removed', contact: null };
  const name = [guest.name, guest.household].filter((s) => s && s.trim()).join(' · ');
  const contact = [guest.phone, guest.email].filter((s) => s && s.trim()).join(' · ');
  return { name: name || 'A guest', contact: contact || null };
}

/** The reservations list's answer, made safe (`{items, nextCursor}`). */
export function normalizeReservationPage(raw: unknown): { items: ReservationListItem[]; nextCursor: string | null } {
  const o = raw as { items?: unknown; nextCursor?: unknown } | null;
  const items = Array.isArray(o?.items)
    ? (o.items as ReservationListItem[]).filter((x) => x && typeof x === 'object' && x.reservation && typeof x.reservation.id === 'string')
    : [];
  return { items, nextCursor: typeof o?.nextCursor === 'string' ? o.nextCursor : null };
}

// --- errors -----------------------------------------------------------------------------------------

export type RegistryAdminAction = 'list' | 'create' | 'update' | 'delete' | 'reorder' | 'reservations' | 'reservation' | 'toggle';

function countFrom(details: unknown, keys: string[]): number | null {
  if (!details || typeof details !== 'object') return null;
  for (const key of keys) {
    const v = (details as Record<string, unknown>)[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return Math.floor(v);
  }
  return null;
}

/** How many are reserved, from a 409 below_reserved. */
export function reservedFrom(details: unknown): number | null {
  return countFrom(details, ['quantityReserved', 'reserved', 'min']);
}

/** How many active reservations, from a 409 has_reservations. */
export function activeReservationsFrom(details: unknown): number | null {
  return countFrom(details, ['activeReservations', 'reservations', 'count']);
}

/** A sentence for the couple from an API error on the Registry tab. Never shows raw server messages. */
export function registryAdminErrorMessage(
  error: Pick<ApiErrorBody, 'code' | 'details'>,
  status: number,
  action: RegistryAdminAction,
): string {
  switch (error.code) {
    case 'network_unavailable':
      return WAKING_UP;
    case 'below_reserved': {
      const n = reservedFrom(error.details);
      return n === null
        ? 'Guests have already reserved more than that. Choose a bigger number, or cancel some reservations first.'
        : belowReservedText(n);
    }
    case 'has_reservations': {
      const n = activeReservationsFrom(error.details);
      return n === 1
        ? 'A guest has reserved this gift.'
        : n
          ? `${n} guests have reserved this gift.`
          : 'Guests have reserved this gift.';
    }
    case 'version_conflict':
      return 'Your partner (or another tab) changed this gift while you were editing. We’ve loaded the latest details; check them and save again.';
    case 'limit_reached':
      return `A registry can have up to ${REGISTRY_LIMITS.items} gifts.`;
    case 'not_found':
      if (action === 'list' || action === 'create' || action === 'toggle') return 'We couldn’t find this celebration. It may have been deleted.';
      if (action === 'reservation') return 'That reservation no longer exists. Reload to see the latest.';
      return 'That gift no longer exists. Your partner (or another tab) may have deleted it. Reload to see the latest list.';
    case 'reservation_not_active': {
      const st = (error.details as { status?: unknown } | null)?.status;
      return st === 'delivered'
        ? 'That reservation is already marked delivered. Reload to see the latest.'
        : st === 'cancelled'
          ? 'That reservation was already cancelled. Reload to see the latest.'
          : 'That reservation has already changed. Reload to see the latest.';
    }
    case 'conflict':
      return action === 'reservation'
        ? 'That reservation has already changed (cancelled or delivered). Reload to see the latest.'
        : 'Something changed at the same time. Please try again.';
    case 'rate_limited':
      return 'That was a lot of changes at once. Please wait a minute and try again.';
    case 'validation_failed':
      return itemValidationMessage(error.details);
    default:
      return friendlyError(error, status);
  }
}

function itemValidationMessage(details: unknown): string {
  const items = Array.isArray(details) ? (details as Array<{ path?: unknown }>) : [];
  const paths = items.map((d) => (typeof d.path === 'string' ? d.path : Array.isArray(d.path) ? d.path.join('/') : '')).join(' ');
  if (/imageUrl/.test(paths)) return 'The picture link must be a full address starting with https://';
  if (/productUrl/.test(paths)) return 'The shop link must be a full address starting with https://';
  if (/pricePaise/.test(paths)) return `The price can be up to ${formatRupees(MAX_PAISE)}.`;
  if (/quantityRequired/.test(paths)) return `How many can be from 1 to ${REGISTRY_LIMITS.quantityRequired}.`;
  if (/description/.test(paths)) return `The description can be up to ${REGISTRY_LIMITS.description} characters.`;
  if (/name/.test(paths)) return `Please give the gift a name (up to ${REGISTRY_LIMITS.name} characters).`;
  if (/itemIds/.test(paths)) return 'The list changed while you were reordering. Reload and try again.';
  return 'Some details aren’t quite right. Please check the form and try again.';
}
