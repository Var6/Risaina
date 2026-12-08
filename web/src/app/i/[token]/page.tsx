import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import styles from '@/components/public/public.module.css';
import { friendlyError, WAKING_UP } from '@/lib/errors';
import { buildInvitationView } from '@/lib/invitation';
import { getPersonalInvitation, isPreviewBot, PERSONAL_TOKEN_PATTERN } from '@/lib/public';
import { contextFrom } from '@/lib/session/backend';
import { siteUrl } from '@/lib/site';
import { Invitation } from '@/templates';

// Personal: rendered for every visit, never cached (no ISR), and each visit is recorded as an open.
export const dynamic = 'force-dynamic';

// The same for everyone (no names): link previews and search engines never see who the link is for.
export const metadata: Metadata = {
  title: { absolute: 'You’re invited' },
  description: 'A personal invitation, made with Risaina.',
  robots: { index: false, follow: false, nocache: true },
  // The token is in this page's address: never pass it on to other sites (also sent as a header).
  referrer: 'no-referrer',
  openGraph: {
    type: 'website',
    siteName: 'Risaina',
    title: 'You’re invited',
    description: 'A personal invitation, made with Risaina.',
    images: [{ url: '/assets/og-image.jpg', width: 1024, height: 500, alt: 'Risaina' }],
  },
};

type Props = { params: Promise<{ token: string }> };

/** /i/{token}: a guest's personal invitation (stage 3). */
export default async function PersonalInvitationPage({ params }: Props) {
  const [{ token }, h] = await Promise.all([params, headers()]);
  if (!PERSONAL_TOKEN_PATTERN.test(token)) notFound();

  // A chat app fetching a preview isn't the guest opening the link: answer without asking the API.
  if (isPreviewBot(h.get('user-agent'))) return <PreviewPlaceholder />;

  const result = await getPersonalInvitation(token, contextFrom(h));
  if (result.kind === 'missing') notFound();
  if (result.kind === 'unavailable') {
    return (
      <TryAgain
        token={token}
        message={result.code === 'network_unavailable' ? WAKING_UP : friendlyError({ code: result.code }, 500)}
      />
    );
  }
  // The RSVP form gets the token to send with the reply (this page is never cached; the form never stores it).
  const view = buildInvitationView({ ...result.data, siteUrl: siteUrl(), mode: 'personal', token });
  return <Invitation view={view} />;
}

function PreviewPlaceholder() {
  return (
    <div className={styles.page}>
      <main className={styles.unavailable} id="main">
        <div>
          <p className={styles.over}>Risaina</p>
          <h1>You’re invited</h1>
          <p>Open this link to see your invitation.</p>
        </div>
      </main>
    </div>
  );
}

function TryAgain({ token, message }: { token: string; message: string }) {
  return (
    <div className={styles.page}>
      <main className={styles.unavailable} id="main">
        <div>
          <p className={styles.over}>Your invitation</p>
          <h1>Just a moment</h1>
          <p role="alert">{message}</p>
          <p>
            <Link className="btn btn-primary" href={`/i/${token}`} prefetch={false}>
              Try again
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
