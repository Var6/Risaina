import { imageBox, type PublicEventInvitation, photoSrcSet } from '@/lib/media';
import styles from './photos.module.css';

/**
 * An event's own invitation (stage 10): pictures inline, a PDF as "Open the invitation (PDF)", a page as a button.
 * Nothing in template mode. External links go out with no referrer; the server already left out broken pictures.
 */
export function EventInvitation({
  invitation,
  eventTitle,
  pillClassName,
}: {
  invitation: PublicEventInvitation;
  eventTitle: string;
  /** The template's own button style for the links. */
  pillClassName?: string;
}) {
  if (invitation.mode !== 'media' || invitation.items.length === 0) return null;
  const images = invitation.items.filter((i) => i.type === 'image');
  const links = invitation.items.filter((i) => i.type !== 'image');
  return (
    <div className={styles.invitation}>
      {images.map((item, index) => {
        const box = imageBox(item.width, item.height);
        return (
          <figure key={`${item.url}-${index}`} style={{ margin: 0 }}>
            {/* The couple's invitation picture (a signed link or their own link): a plain <img>, no referrer. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className={styles.invitationImage}
              src={item.url}
              srcSet={photoSrcSet(item)}
              sizes="(max-width: 800px) 100vw, 700px"
              alt={item.caption || (images.length > 1 ? `Invitation for ${eventTitle}, page ${index + 1}` : `Invitation for ${eventTitle}`)}
              width={box.width}
              height={box.height}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
            />
            {item.caption ? <figcaption className={styles.invitationCaption}>{item.caption}</figcaption> : null}
          </figure>
        );
      })}
      {links.length > 0 ? (
        <div className={styles.invitationLinks}>
          {links.map((item, index) => (
            <a
              key={`${item.url}-${index}`}
              className={pillClassName ?? 'btn btn-secondary'}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
            >
              {item.type === 'pdf' ? (item.caption ? `${item.caption} (PDF)` : 'Open the invitation (PDF)') : item.caption || 'Open the invitation'}
              <span className="visually-hidden"> (opens in a new tab)</span> ↗
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Album links ("Full album on Google Photos"), as the template's buttons. */
export function AlbumLinks({ links, pillClassName }: { links: Array<{ title: string; url: string }>; pillClassName?: string }) {
  if (links.length === 0) return null;
  return (
    <ul className={styles.albumLinks}>
      {links.map((link, index) => (
        <li key={`${link.url}-${index}`}>
          <a className={pillClassName ?? 'btn btn-secondary'} href={link.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
            {link.title}
            <span className="visually-hidden"> (opens in a new tab)</span> ↗
          </a>
        </li>
      ))}
    </ul>
  );
}
