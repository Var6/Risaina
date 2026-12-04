import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { Brand } from '@/components/Brand';
import { LegalLink } from '@/components/LegalLink';
import { PlayBadge } from '@/components/PlayBadge';
import { SiteFooter } from '@/components/SiteFooter';
import { PLAY_URL } from '@/lib/site';
import styles from './home.module.css';

export const metadata: Metadata = {
  title: { absolute: 'Risaina: always a little closer' },
  alternates: { canonical: '/' },
  openGraph: { url: '/' },
};

const JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'MobileApplication',
  name: 'Risaina',
  operatingSystem: 'ANDROID',
  applicationCategory: 'CommunicationApplication',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  url: 'https://risaina.app/',
  downloadUrl: PLAY_URL,
};

const SHOT = { width: 320, height: 569, sizes: '(max-width: 860px) 45vw, 260px' } as const;

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <header className={styles.hero}>
        <nav className={`wrap ${styles.nav}`} aria-label="Main">
          <Brand tone="light" />
          <div className={styles.navLinks}>
            <Link className={styles.navLink} href="/signin">
              Sign in
            </Link>
            <a className={styles.navCta} href={PLAY_URL}>
              Get the app
            </a>
          </div>
        </nav>

        <div className={`wrap ${styles.heroBody}`}>
          <div>
            <p className="overline">For two people, a long way apart</p>
            <h1>
              Always a little <em>closer.</em>
            </h1>
            <p className={styles.lede}>
              A small, private app for the two of you. Tiny signals through the day, a shared calendar, your memories
              in one place, and an SOS that rings even on silent.
            </p>
            <div className={styles.ctaRow}>
              <PlayBadge />
              <span className={styles.free}>Free · No ads · Android</span>
            </div>
          </div>
          <div className={styles.heroPhone}>
            <Image
              className={styles.phone}
              src="/assets/shots/01-closer-wherever-you-are.jpg"
              alt="Risaina's Home screen: your partner's weather, how long you've been together and a big button to send a touch"
              width={360}
              height={640}
              sizes="(max-width: 860px) 280px, 340px"
              priority
            />
          </div>
        </div>
      </header>

      <main id="main">
        <section className={`wrap ${styles.wedding}`} aria-labelledby="wedding">
          <div className={styles.weddingText}>
            <p className="overline">New · on the web</p>
            <h2 id="wedding">
              Create your <em>wedding website.</em>
            </h2>
            <p className={styles.weddingLede}>
              One beautiful link for every celebration, from the Haldi to the Reception. Share it on WhatsApp and
              your guests always know where to be, and when.
            </p>
            <ul className={styles.ticks}>
              <li>
                <strong>Every event, one place.</strong> Dates, venues with a map, the evening&apos;s schedule and the
                dress code.
              </li>
              <li>
                <strong>Times that make sense.</strong> Set in your city&apos;s time, so 7 pm in Jaipur reads 7 pm for
                everyone.
              </li>
              <li>
                <strong>Better together.</strong> Start on your own; your partner can join and edit with you.
              </li>
            </ul>
            <div className={styles.weddingCtas}>
              <Link className="btn btn-primary" href="/signup?next=/dashboard/new">
                Create your website
              </Link>
              <Link className="btn btn-secondary" href="/signin?next=/dashboard">
                I already have an account
              </Link>
            </div>
            <p className="small">Free. No app needed to start.</p>
          </div>

          <div className={styles.invite} aria-hidden="true">
            <p className={styles.inviteOver}>Together with their families</p>
            <p className={styles.inviteNames}>
              Aanya <span>&amp;</span> Kabir
            </p>
            <p className={styles.inviteLink}>risaina.app/aanya-kabir</p>
            <ul className={styles.inviteEvents}>
              <li>
                <span>🌼</span> Haldi <small>Fri, 12 Feb · 10:00 am</small>
              </li>
              <li>
                <span>🎶</span> Sangeet <small>Fri, 12 Feb · 7:30 pm</small>
              </li>
              <li>
                <span>💒</span> Wedding <small>Sat, 13 Feb · 6:00 pm</small>
              </li>
              <li>
                <span>🥂</span> Reception <small>Sun, 14 Feb · 8:00 pm</small>
              </li>
            </ul>
          </div>
        </section>

        <section className={`wrap ${styles.band}`} aria-labelledby="close">
          <div>
            <p className="overline">Through the day</p>
            <h2 id="close">
              Small things that say <em>I&apos;m here.</em>
            </h2>
            <ul className={styles.ticks}>
              <li>
                <strong>Touch pings.</strong> One tap sends a &ldquo;thinking of you&rdquo;, a hug or a goodnight.
                Their phone answers with a soft heartbeat buzz.
              </li>
              <li>
                <strong>Chat</strong> with photos, voice notes and view-once pictures.
              </li>
              <li>
                <strong>Widgets</strong> that glow on your home screen when they reach out.
              </li>
              <li>
                <strong>Gifts</strong>: little stickers with a line of your own.
              </li>
            </ul>
          </div>
          <div className={styles.shots}>
            <Image src="/assets/shots/03-little-notes.jpg" alt="The chat between the two of you" {...SHOT} />
            <Image
              src="/assets/shots/02-home-screen-widget.jpg"
              alt="The Us widget on a home screen, glowing after a ping"
              {...SHOT}
            />
          </div>
        </section>

        <section className={`wrap ${styles.band} ${styles.reverse}`} aria-labelledby="plan">
          <div className={styles.bandText}>
            <p className="overline">Plans and memories</p>
            <h2 id="plan">
              The next visit, <em>already counting down.</em>
            </h2>
            <ul className={styles.ticks}>
              <li>
                <strong>A shared calendar</strong> with reminders on both phones. Your anniversary and birthdays are
                there from the start.
              </li>
              <li>
                <strong>Lists</strong> with checkboxes, numbers or bullets. See who ticked what, even offline.
              </li>
              <li>
                <strong>From chat:</strong> long-press a message to add it to the calendar or make it a to-do.
              </li>
              <li>
                <strong>Memories</strong>: your chat photos in one shared album.
              </li>
            </ul>
          </div>
          <div className={styles.shots}>
            <Image src="/assets/shots/08-plan-the-next-visit.jpg" alt="A shared checklist for the next trip" {...SHOT} />
            <Image
              src="/assets/shots/05-their-world.jpg"
              alt="Your partner's world: their weather, time and birthday"
              {...SHOT}
            />
          </div>
        </section>

        <section className={`wrap ${styles.featureGrid}`} aria-labelledby="more">
          <h2 id="more" className="center">
            And a few things <em>made for distance</em>
          </h2>
          <div className={styles.cards}>
            <article className={styles.card}>
              <span className={styles.emoji} aria-hidden="true">
                ☀️
              </span>
              <h3>Wake together</h3>
              <p>One alarm that rings on both phones at the same moment, even in different time zones. &ldquo;I&apos;m up&rdquo; tells the other.</p>
            </article>
            <article className={styles.card}>
              <span className={styles.emoji} aria-hidden="true">
                🎲
              </span>
              <h3>Play together</h3>
              <p>Tic-tac-toe, a trivia duel and This or That. The winner sets a blind truth or dare.</p>
            </article>
            <article className={styles.card}>
              <span className={styles.emoji} aria-hidden="true">
                🕰️
              </span>
              <h3>Their time and weather</h3>
              <p>See the sky over their city and what time it is there. Only if they choose to share it.</p>
            </article>
          </div>
        </section>

        <section className={`wrap ${styles.band}`} aria-labelledby="safe">
          <div>
            <p className="overline">When it matters</p>
            <h2 id="safe">
              An SOS that <em>rings like an alarm.</em>
            </h2>
            <ul className={styles.ticks}>
              <li>
                <strong>SOS</strong> rings on your partner&apos;s phone even on silent, until they tap &ldquo;I&apos;m
                on it&rdquo;. You see when it reached them.
              </li>
              <li>
                <strong>Panic button</strong>: hold for two seconds to send an SOS and share where you are for two
                hours.
              </li>
              <li>
                <strong>Live location</strong> is off until you turn it on. Only you can start it, and nothing is kept
                after you stop.
              </li>
            </ul>
            <p className={styles.note}>
              Risaina is not an emergency service. If you are in danger, call your local emergency number.
            </p>
          </div>
          <div className={styles.shots}>
            <Image src="/assets/shots/07-sos-rings-like-an-alarm.jpg" alt="The SOS alarm screen" {...SHOT} />
            <Image
              src="/assets/shots/06-share-location-when-you-choose.jpg"
              alt="Safety settings: one switch for live location and a hold-to-send panic button"
              {...SHOT}
            />
          </div>
        </section>

        <section className={`wrap ${styles.private}`} aria-labelledby="private">
          <h2 id="private" className="center">
            Just the two of you
          </h2>
          <div className={styles.promises}>
            <p>
              <strong>Exactly two people.</strong> No feeds, no followers, no strangers.
            </p>
            <p>
              <strong>No ads, no analytics.</strong> Nothing is sold, ever.
            </p>
            <p>
              <strong>Yours to take or delete.</strong> Export everything, or delete your account any time.
            </p>
          </div>
          <p className="small center">
            Everything travels encrypted (TLS). Messages are not end-to-end encrypted.{' '}
            <LegalLink href="/privacy">Read the privacy policy</LegalLink>.
          </p>
        </section>

        <section className={`wrap ${styles.final}`} aria-labelledby="final">
          <Image src="/assets/mark.png" alt="" width={72} height={72} />
          <h2 id="final">Closer, wherever you are.</h2>
          <PlayBadge />
          <p className="small">You both need Risaina on an Android phone.</p>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
