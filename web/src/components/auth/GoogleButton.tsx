'use client';

import Script from 'next/script';
import { useCallback, useEffect, useRef, useState } from 'react';

interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleAccountsId {
  initialize(config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    ux_mode?: 'popup' | 'redirect';
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    context?: 'signin' | 'signup' | 'use';
  }): void;
  renderButton(
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon';
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
      shape?: 'rectangular' | 'pill' | 'circle' | 'square';
      width?: number;
      logo_alignment?: 'left' | 'center';
    },
  ): void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleAccountsId } };
  }
}

/**
 * "Continue with Google" through Google Identity Services. Rendered only when NEXT_PUBLIC_GOOGLE_CLIENT_ID is
 * set (the caller checks). The ID token goes to our own route handler, never to the API from the browser.
 */
export function GoogleButton({
  clientId,
  mode,
  next,
  onError,
  onPending,
}: {
  clientId: string;
  mode: 'signin' | 'signup';
  next: string;
  onError: (message: string | null) => void;
  onPending: (pending: boolean) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  const handleCredential = useCallback(
    async (response: GoogleCredentialResponse) => {
      if (!response.credential) {
        onError('Google sign-in didn’t complete. Please try again.');
        return;
      }
      onError(null);
      onPending(true);
      try {
        const res = await fetch('/api/session/google', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ credential: response.credential, next }),
        });
        const data = (await res.json().catch(() => null)) as
          | { ok: true; next: string }
          | { ok: false; error: { message: string } }
          | null;
        if (data?.ok) {
          window.location.assign(data.next);
          return;
        }
        onError(data && !data.ok ? data.error.message : 'Google sign-in didn’t work. Please try again.');
      } catch {
        onError('We couldn’t reach Risaina. Check your connection and try again.');
      }
      onPending(false);
    },
    [next, onError, onPending],
  );

  // Google calls back long after render; always reach the latest handler.
  const latest = useRef(handleCredential);
  useEffect(() => {
    latest.current = handleCredential;
  }, [handleCredential]);

  function init() {
    if (!holder.current || !window.google) {
      setFailed(true);
      return;
    }
    try {
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: (response) => latest.current(response),
        ux_mode: 'popup',
        context: mode === 'signup' ? 'signup' : 'signin',
        cancel_on_tap_outside: true,
      });
      const width = Math.min(400, Math.max(240, holder.current.offsetWidth || 320));
      window.google.accounts.id.renderButton(holder.current, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'pill',
        width,
        logo_alignment: 'center',
      });
    } catch {
      setFailed(true);
    }
  }

  return (
    <div>
      <Script
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onReady={init}
        onError={() => setFailed(true)}
      />
      <div ref={holder} style={{ minHeight: 44, display: 'flex', justifyContent: 'center' }} />
      {failed ? <p className="hint center">Google sign-in couldn’t load. Use your email instead.</p> : null}
    </div>
  );
}
