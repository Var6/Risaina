'use client';

import { useSyncExternalStore } from 'react';
import { safeStorage } from '@/lib/rsvp';

/**
 * Reads one storage key as a string, after hydration only (the server and the first render see null), and
 * re-renders when this page changes it (call notifyStoredValues after a write) or another tab does (the
 * `storage` event). Never throws: blocked storage reads as null.
 */

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export function notifyStoredValues(): void {
  for (const listener of listeners) listener();
}

export function useStoredValue(getStorage: () => Storage | null | undefined, key: string | null): string | null {
  return useSyncExternalStore(
    subscribe,
    () => (key ? safeStorage(getStorage).get(key) : null),
    () => null,
  );
}

const noop = () => () => {};

/** False on the server and during hydration, true afterwards. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}
