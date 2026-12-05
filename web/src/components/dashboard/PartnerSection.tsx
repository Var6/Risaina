import { friendlyError } from '@/lib/errors';
import { getCurrentInvitation, getMe } from '@/lib/server/data';
import { siteUrl } from '@/lib/site';
import { PartnerCard } from './PartnerCard';

/** Loads who the partner is and the open invite (both deduplicated per request), then shows the Partner card. */
export async function PartnerSection({ headingLevel = 'h2' }: { headingLevel?: 'h2' | 'h3' }) {
  const me = await getMe();
  const paired = me.ok && me.data.partner !== null;
  const current = me.ok && !paired ? await getCurrentInvitation() : null;
  const failed = !me.ok ? me : current && !current.ok ? current : null;

  return (
    <PartnerCard
      partnerName={me.ok ? (me.data.partner?.displayName ?? null) : null}
      invitation={current?.ok ? current.data.invitation : null}
      myName={me.ok ? me.data.user.displayName.split(/\s+/)[0] || null : null}
      siteUrl={siteUrl()}
      loadError={failed && !failed.ok ? friendlyError(failed.error, failed.status) : null}
      headingLevel={headingLevel}
    />
  );
}
