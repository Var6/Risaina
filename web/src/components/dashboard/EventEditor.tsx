'use client';

import { useState } from 'react';
import type { MediaRead } from '@/lib/media-admin';
import { invitationModeOf } from '@/lib/media-admin';
import type { CelebrationEvent } from '@/lib/types';
import { EventForm } from './EventForm';
import { InvitationSection } from './photos/InvitationSection';

/**
 * Editing an event: its form, then its invitation (stage 10). The invitation saves on its own; when it changes the
 * event's version, the form takes the new one so its Save doesn't report a clash with itself.
 */
export function EventEditor({
  celebrationId,
  celebrationSlug,
  timeZone,
  event,
  invitation,
}: {
  celebrationId: string;
  celebrationSlug: string;
  timeZone: string;
  event: CelebrationEvent;
  invitation: MediaRead;
}) {
  const [latestVersion, setLatestVersion] = useState<number | undefined>(undefined);
  return (
    <>
      <EventForm celebrationId={celebrationId} celebrationSlug={celebrationSlug} timeZone={timeZone} event={event} latestVersion={latestVersion} />
      <InvitationSection
        celebrationId={celebrationId}
        slug={celebrationSlug}
        eventId={event.id}
        initialMode={invitationModeOf(event)}
        read={invitation}
        onVersion={setLatestVersion}
      />
    </>
  );
}
