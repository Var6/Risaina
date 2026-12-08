'use client';

import { useState } from 'react';

export function CopyButton({
  text,
  label = 'Copy link',
  copiedText = 'Link copied',
}: {
  text: string;
  label?: string;
  /** What screen readers hear after copying. */
  copiedText?: string;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 2500);
  }

  return (
    <>
      <button type="button" className="btn btn-secondary btn-small" onClick={copy}>
        {state === 'copied' ? 'Copied ✓' : label}
      </button>
      <span className="visually-hidden" aria-live="polite">
        {state === 'copied' ? copiedText : state === 'failed' ? 'Couldn’t copy. Select it and copy it yourself.' : ''}
      </span>
    </>
  );
}
