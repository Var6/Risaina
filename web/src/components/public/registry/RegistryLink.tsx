'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { InvitationRegistryView } from '@/lib/invitation';
import { browserSessionStorage, createPersonalStore } from '@/lib/registry';

const personal = createPersonalStore(browserSessionStorage);

/**
 * The link to the gift registry (stage 6). The template decides how it looks (`className`, children). From a
 * personal page, clicking it hands the guest's identity to the registry page through this tab's sessionStorage,
 * so the registry knows who they are while its URL stays the plain, shareable /{slug}/registry. In the owner's
 * preview it shows but goes nowhere.
 */
export function RegistryLink({
  registry,
  className,
  children,
}: {
  registry: InvitationRegistryView;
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
