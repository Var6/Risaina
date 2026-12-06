'use client';

import { useSyncExternalStore } from 'react';

/**
 * The current time, rounded down to the minute, or null while rendering on the server and hydrating.
 * Anything that depends on "now" (a countdown, "opened 2 days ago") renders a neutral placeholder first,
 * so the server HTML and the first browser render always match.
 */
function subscribe(onChange: () => void): () => void {
  const timer = setInterval(onChange, 30_000);
  const onVisible = () => {
    if (document.visibilityState === 'visible') onChange();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

const minuteNow = () => Math.floor(Date.now() / 60_000) * 60_000;
const serverNow = () => null;

export function useNow(): number | null {
  return useSyncExternalStore(subscribe, minuteNow, serverNow);
}
