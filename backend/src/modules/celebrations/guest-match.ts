import type { ObjectId } from 'mongodb';

/**
 * How two guest records are judged "the same person" (stage 5): the same normalised name plus the
 * same normalised phone or the same email. Used to flag public RSVPs (possibleDuplicateOf) and to
 * skip duplicate import rows. Never used to merge anything.
 */

/** Trimmed, lowercase, inner whitespace collapsed to one space. */
export function normaliseName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Digits only, the last 10 (so +91 98765 43210 and 098765-43210 match); null when there are none. */
export function normalisePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  return digits === '' ? null : digits.slice(-10);
}

export function normaliseEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const e = email.trim().toLowerCase();
  return e === '' ? null : e;
}

export interface MatchablePerson {
  name: string;
  phone?: string | null | undefined;
  email?: string | null | undefined;
}

/**
 * An index of people by name + phone and name + email. `find` returns the first entry added that
 * matches; people with neither phone nor email never match.
 */
export class PersonIndex<T> {
  private readonly byKey = new Map<string, T>();

  add(person: MatchablePerson, value: T): void {
    for (const key of keysOf(person)) {
      if (!this.byKey.has(key)) this.byKey.set(key, value);
    }
  }

  find(person: MatchablePerson): T | undefined {
    for (const key of keysOf(person)) {
      const hit = this.byKey.get(key);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
}

function keysOf(person: MatchablePerson): string[] {
  const name = normaliseName(person.name);
  const keys: string[] = [];
  const phone = normalisePhone(person.phone);
  if (phone) keys.push(`p\u0000${name}\u0000${phone}`);
  const email = normaliseEmail(person.email);
  if (email) keys.push(`e\u0000${name}\u0000${email}`);
  return keys;
}

/** Index of existing guests by id (for the duplicate checks). */
export function indexGuests(guests: (MatchablePerson & { _id: ObjectId })[]): PersonIndex<ObjectId> {
  const index = new PersonIndex<ObjectId>();
  for (const g of guests) index.add(g, g._id);
  return index;
}
