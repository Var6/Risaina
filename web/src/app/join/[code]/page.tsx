import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import Link from 'next/link';
import { Brand } from '@/components/Brand';
import { AcceptInvite } from '@/components/join/AcceptInvite';
import { LocalTime } from '@/components/LocalTime';
import styles from '@/components/auth/auth.module.css';
import { SiteFooter } from '@/components/SiteFooter';
import { friendlyError, WAKING_UP } from '@/lib/errors';
import { authLinksFor, isJoinCode, joinPath, normaliseJoinCode } from '@/lib/join';
import { getMe } from '@/lib/server/data';
import { backendFetch, contextFrom } from '@/lib/session/backend';
import { ACCESS_COOKIE, REFRESH_COOKIE } from '@/lib/session/constants';
import type { ApiResult, InvitationPreview } from '@/lib/types';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Join your partner',
  description: 'Your partner invited you to plan your wedding together on Risaina.',
  robots: { index: false, follow: false },
  // The invite code is in this page's address: never pass it on to other sites.
  referrer: 'no-referrer',
};

type Props = { params: Promise<{ code: string }> };

/**
 * /join/{code}: a partner invite link (stage 2). Shows who sent it, then sign-up / sign-in (coming back here
 * through `next`) or the Accept button. Android opens the same link in the Risaina app through App Links.
 */
export default async function JoinPage({ params }: Props) {
  const { code: raw } = await params;
  const code = normaliseJoinCode(decodeURIComponentSafe(raw));
  const [jar, h] = await Promise.all([cookies(), headers()]);
  const signedIn = Boolean(jar.get(ACCESS_COOKIE)?.value || jar.get(REFRESH_COOKIE)?.value);

  const preview: ApiResult<InvitationPreview> = isJoinCode(code)
    ? await backendFetch<InvitationPreview>(`/public/invitations/preview?code=${encodeURIComponent(code)}`, {
        ...contextFrom(h),
        timeoutMs: 60_000,
      })
    : { ok: false, status: 404, error: { code: 'not_found', message: 'Invitation not found' } };

  return (
    <div className={styles.page}>
      <header className={`wrap ${styles.top}`}>
        <Brand href={signedIn ? '/dashboard' : '/'} />
      </header>
      <main className={styles.main} id="main">
        <div className={styles.panel}>
          {preview.ok ? (
            <Invite code={code} preview={preview.data} signedIn={signedIn} />
          ) : preview.status === 404 ? (
            <Expired signedIn={signedIn} />
          ) : (
            <Unavailable code={code} message={preview.error.code === 'network_unavailable' ? WAKING_UP : friendlyError(preview.error, preview.status, 'signin')} />
          )}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

async function Invite({ code, preview, signedIn }: { code: string; preview: InvitationPreview; signedIn: boolean }) {
  const name = preview.inviterName;
  const links = authLinksFor(code);
  const me = signedIn ? await getMe() : null;

  return (
    <>
      <p className="overline">Partner invite</p>
      <h1>
        {name} invited you to plan <em>together</em> on Risaina
      </h1>
      <p className={styles.intro}>
        Accept to pair your accounts. You’ll both be able to edit and publish your wedding websites, and you’ll be
        paired in the Risaina app too.
      </p>
      <div className="card stack">
        {!me ? (
          <div className="stack-sm">
            <Link className="btn btn-primary btn-block" href={links.signup}>
              Create your account
            </Link>
            <Link className="btn btn-secondary btn-block" href={links.signin}>
              I already have an account
            </Link>
            <p className="hint center">You’ll come straight back here to accept.</p>
          </div>
        ) : !me.ok ? (
          <div className="alert alert-error" role="alert">
            <p>{friendlyError(me.error, me.status)}</p>
            <p>
              <Link href={joinPath(code)}>Try again</Link>
            </p>
          </div>
        ) : me.data.partner ? (
          <div className="stack-sm">
            <div className="alert alert-warning" role="status">
              You’re already paired with {me.data.partner.displayName}. To pair with someone else, unlink first in
              Settings in the Risaina app.
            </div>
            <Link className="btn btn-secondary btn-block" href="/dashboard">
              Go to your dashboard
            </Link>
          </div>
        ) : (
          <div className="stack-sm">
            <p className="small">
              Signed in as <strong>{me.data.user.displayName}</strong>.
            </p>
            <AcceptInvite code={code} inviterName={name} />
          </div>
        )}
        <p className="hint center">
          This link works once and expires <LocalTime iso={preview.expiresAt} />.
        </p>
      </div>
      <p className="hint center" style={{ marginTop: 16 }}>
        Have the Risaina app? Open this link on your phone.
      </p>
    </>
  );
}

function Expired({ signedIn }: { signedIn: boolean }) {
  return (
    <>
      <p className="overline">Partner invite</p>
      <h1>
        This link has expired <em>or was used</em>
      </h1>
      <p className={styles.intro}>
        Invite links work once and last 24 hours. Ask your partner to make a new one from their Risaina dashboard or
        the app.
      </p>
      <div className="card stack-sm">
        {signedIn ? (
          <Link className="btn btn-primary btn-block" href="/dashboard">
            Go to your dashboard
          </Link>
        ) : (
          <>
            <Link className="btn btn-primary btn-block" href="/signup">
              Create your wedding website
            </Link>
            <Link className="btn btn-secondary btn-block" href="/signin">
              Sign in
            </Link>
          </>
        )}
      </div>
    </>
  );
}

function Unavailable({ code, message }: { code: string; message: string }) {
  return (
    <>
      <p className="overline">Partner invite</p>
      <h1>
        Just a <em>moment</em>
      </h1>
      <div className="alert alert-error" role="alert">
        <p>{message}</p>
        <p>
          <Link href={joinPath(code)}>Try again</Link>
        </p>
      </div>
    </>
  );
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
