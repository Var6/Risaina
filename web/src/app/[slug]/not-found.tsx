import type { Metadata } from 'next';
import { InvitationUnavailable } from '@/components/public/InvitationUnavailable';

export const metadata: Metadata = {
  title: 'Invitation not available',
  robots: { index: false, follow: false },
};

/** Shown with status 404 for /{slug} and /{slug}/{eventSlug} when there is nothing published to show. */
export default function CelebrationNotFound() {
  return <InvitationUnavailable />;
}
