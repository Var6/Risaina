'use client';

import { useState } from 'react';

export function CopyButton({ text, label = 'Copy link' }: { text: string; label?: string }) {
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
        {state === 'copied' ? 'Link copied' : state === 'failed' ? 'Couldn’t copy. Select the link and copy it.' : ''}
      </span>
    </>
  );
}
