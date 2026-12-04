'use client';

import { useEffect, useState } from 'react';

/** True once `pending` has lasted 4 s: time to say the server may be waking up (Render free tier). */
export function useSlowFlag(pending: boolean, afterMs = 4000): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setSlow(true), afterMs);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [pending, afterMs]);
  return pending && slow;
}

export const SLOW_TEXT = 'Waking the server up… this can take up to a minute the first time.';
