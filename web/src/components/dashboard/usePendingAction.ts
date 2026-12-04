'use client';

import { useTransition } from 'react';
import { useSlowFlag } from '../useSlowFlag';

export { SLOW_TEXT } from '../useSlowFlag';

/** Runs a server action in a transition and says when it is slow (the API may be waking up). */
export function usePendingAction() {
  const [pending, startTransition] = useTransition();
  const slow = useSlowFlag(pending);
  return { pending, slow, run: startTransition };
}
