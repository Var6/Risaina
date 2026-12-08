import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CelebrationTabs } from '@/components/dashboard/CelebrationTabs';
import { DeleteCelebration } from '@/components/dashboard/DeleteCelebration';
import { EventsSection } from '@/components/dashboard/EventsSection';
import { NextSteps } from '@/components/dashboard/overview/NextSteps';
import { OverviewTotals } from '@/components/dashboard/overview/OverviewTotals';
import { RecentActivity } from '@/components/dashboard/overview/RecentActivity';
import { WaitingForYou } from '@/components/dashboard/overview/WaitingForYou';
import { LinksToFix } from '@/components/dashboard/overview/LinksToFix';
import { SharePanel } from '@/components/dashboard/SharePanel';
import { PartnerSection } from '@/components/dashboard/PartnerSection';
import { SettingsForm } from '@/components/dashboard/SettingsForm';
import { StatusCard } from '@/components/dashboard/StatusCard';
import { friendlyError } from '@/lib/errors';
import { nextSteps, overviewFrom, totalsCards, waitingLine } from '@/lib/overview';
import { linksToFixFrom } from '@/lib/media-admin';
import { getCelebration, getLinkChecks, getMe, getOverview } from '@/lib/server/data';
import { invitationShareText } from '@/lib/share';
import { formatLongDate } from '@/lib/time';
import { mainEvent } from '@/lib/invitation';
import { siteHost, siteUrl } from '@/lib/site';
import { zoneOptions } from '@/lib/zones';
import styles from '@/app/dashboard/dashboard.module.css';

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const res = await getCelebration(id);
  return { title: res.ok ? res.data.celebration.title : 'Celebration' };
}

/**
 * Dashboard → Overview: the couple's home for their site. Stage 9 adds what's waiting, the totals, the next steps
 * and recent activity from GET …/overview; when that call fails (or an older server has no such route) the page
 * shows exactly what it showed before: events, settings, the share link and publishing, the partner card.
 */
export default async function CelebrationPage({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  // Stage 10: the site's external links and their last check (an older server answers 404: no card).
  const [res, overviewRes, linkChecksRes] = await Promise.all([getCelebration(id), getOverview(id), getLinkChecks(id)]);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return (
      <div className="alert alert-error" role="alert">
        <p>{friendlyError(res.error, res.status)}</p>
        <p>
          <Link href={`/dashboard/${id}`}>Try again</Link> · <Link href="/dashboard">Your celebrations</Link>
        </p>
      </div>
    );
  }
  const { celebration, events } = res.data;
  const me = await getMe();
  const partnerName = me.ok ? (me.data.partner?.displayName ?? null) : null;
  const notice = query.saved === 'event' ? 'Event saved.' : null;
  const overview = overviewFrom(overviewRes);
  const waiting = overview ? waitingLine(overview.money) : null;
  const linksToFix = linksToFixFrom(linkChecksRes);
  const main = mainEvent(events);
  const site = siteUrl();
  const shareMessage = invitationShareText({
    names: celebration.partnerNames,
    url: `${site}/${celebration.slug}`,
    dateLabel: main ? formatLongDate(main.startsAt, celebration.timeZone) : null,
  });

  return (
    <div className="stack">
      <div>
        <Link className={styles.back} href="/dashboard">
          ← Your celebrations
        </Link>
        <div className={styles.pageHead} style={{ marginBottom: 0 }}>
          <div>
            <p className="overline">
              {celebration.role === 'partner' ? `Shared by ${partnerName ?? 'your partner'}` : 'Celebration'}
            </p>
            <h1>{celebration.title}</h1>
          </div>
        </div>
        <CelebrationTabs id={celebration.id} active="overview" />
      </div>

      {query.created ? (
        <div className="alert alert-success" role="status">
          Your celebration is ready. Next, add your events, then publish when you&apos;re happy with it.
        </div>
      ) : null}

      {waiting ? <WaitingForYou id={celebration.id} line={waiting} /> : null}

      <div className={styles.overview}>
        <div className={styles.main_col}>
          <LinksToFix id={celebration.id} rows={linksToFix} />
          {overview ? (
            <>
              <OverviewTotals cards={totalsCards(overview, celebration.id)} />
              <NextSteps steps={nextSteps(overview, celebration)} />
              <RecentActivity items={overview.recent} />
            </>
          ) : null}
          <EventsSection celebration={celebration} events={events} notice={notice} />
          <SettingsForm celebration={celebration} host={siteHost()} zones={zoneOptions()} />
        </div>
        <aside className={styles.side} aria-label="Publishing and sharing">
          <div className={styles.statusSlot}>
            <StatusCard celebration={celebration} siteUrl={site} eventCount={events.length} />
          </div>
          <SharePanel
            site={site}
            slug={celebration.slug}
            names={celebration.partnerNames}
            message={shareMessage}
            published={celebration.status === 'published'}
            events={events.map((e) => ({ slug: e.slug, title: e.title }))}
          />
          <PartnerSection />
          {celebration.role === 'owner' ? (
            <DeleteCelebration id={celebration.id} slug={celebration.slug} title={celebration.title} />
          ) : null}
        </aside>
      </div>
    </div>
  );
}
