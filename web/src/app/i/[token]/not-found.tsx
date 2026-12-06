import type { Metadata } from 'next';
import { InvitationUnavailable } from '@/components/public/InvitationUnavailable';

export const metadata: Metadata = {
  title: 'Invitation not available',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

/** Unknown, replaced or switched-off personal links, with status 404. */
export default function PersonalNotFound() {
  return <InvitationUnavailable personal />;
}
