'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { InvitationMoneyView, InvitationRegistryView } from '@/lib/invitation';
import { browserSessionStorage, createPersonalStore } from '@/lib/registry';

const personal = createPersonalStore(browserSessionStorage);

/**
 * The link to the gift registry (stage 6). The template decides how it looks (`className`, children). From a
 * personal page, clicking it hands the guest's identity to the registry page through this tab's sessionStorage,
 * so the registry knows who they are while its URL stays the plain, shareable /{slug}/registry. In the owner's
 * preview it shows but goes nowhere. The money gifts link (stages 7–8, `GiftsLink`) is the same, so a guest from a
 * personal link is known on both pages (one sessionStorage entry per site).
 */
export function RegistryLink({
  registry,
  className,
  children,
}: {
  registry: Pick<InvitationRegistryView | InvitationMoneyView, 'kind' | 'slug' | 'path' | 'guestName' | 'token' | 'preview'>;
  className?: string;
  children: ReactNode;
}) {
  if (registry.preview) {
    return (
      <span className={className} aria-disabled="true">
        {children}
      </span>
    );
  }
  return (
    <Link
      href={registry.path}
      className={className}
      onClick={() => {
        if (registry.kind === 'personal' && registry.token) {
          personal.set(registry.slug, { token: registry.token, name: registry.guestName ?? '' });
        }
      }}
    >
      {children}
    </Link>
  );
}

/** "Send a gift" (stages 7–8): the link to /{slug}/gifts, handing over a personal link's identity like the registry's. */
export function GiftsLink({ gifts, className, children }: { gifts: InvitationMoneyView; className?: string; children: ReactNode }) {
  return (
    <RegistryLink registry={gifts} className={className}>
      {children}
    </RegistryLink>
  );
}
