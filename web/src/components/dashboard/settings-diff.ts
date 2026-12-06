import type { UpdateCelebrationInput } from '@/app/dashboard/actions';
import { canonicalTimeZone } from '@/lib/time';
import type { Celebration } from '@/lib/types';

/**
 * The settings form's values, flat. (Personal links moved to the Guests page in stage 3, where the
 * explanation sits next to the links themselves.)
 */
export interface SettingsValues {
  title: string;
  a: string;
  b: string;
  slug: string;
  story: string;
  timeZone: string;
  presenceEnabled: boolean;
  presenceMessage: string;
  giftsMoney: boolean;
  giftsPhysical: boolean;
}

export function valuesOf(c: Celebration): SettingsValues {
  return {
    title: c.title,
    a: c.partnerNames.a,
    b: c.partnerNames.b,
    slug: c.slug,
    story: c.story ?? '',
    timeZone: c.timeZone,
    presenceEnabled: c.presence.enabled,
    presenceMessage: c.presence.message ?? '',
    giftsMoney: c.gifts.money,
    giftsPhysical: c.gifts.physical,
  };
}

/**
 * When newer server data arrives (our own publish, a refresh, a conflict), take the server's value for every
 * field the person hasn't touched and keep their edits for the rest.
 */
export function rebase(draft: SettingsValues, oldBase: SettingsValues, newBase: SettingsValues): SettingsValues {
  const out = { ...newBase };
  for (const key of Object.keys(draft) as Array<keyof SettingsValues>) {
    if (draft[key] !== oldBase[key]) (out as Record<string, unknown>)[key] = draft[key];
  }
  return out;
}

const blankToNull = (s: string) => (s.trim() ? s.trim() : null);

/**
 * Only what changed, shaped for PATCH (partnerNames, presence and gifts merge on the server).
 * Time zones compare by today's name, so Asia/Calcutta and Asia/Kolkata are the same choice; a zone still
 * saved under an old name is sent under its new name with the next save.
 */
export function patchFrom(draft: SettingsValues, base: SettingsValues): UpdateCelebrationInput {
  const patch: UpdateCelebrationInput = {};
  if (draft.title.trim() !== base.title) patch.title = draft.title.trim();
  if (draft.a.trim() !== base.a || draft.b.trim() !== base.b) {
    patch.partnerNames = {};
    if (draft.a.trim() !== base.a) patch.partnerNames.a = draft.a.trim();
    if (draft.b.trim() !== base.b) patch.partnerNames.b = draft.b.trim();
  }
  const slug = draft.slug.replace(/-+$/, '');
  if (slug !== base.slug) patch.slug = slug;
  if (blankToNull(draft.story) !== blankToNull(base.story)) patch.story = blankToNull(draft.story);
  const zone = canonicalTimeZone(draft.timeZone);
  if (zone !== canonicalTimeZone(base.timeZone)) patch.timeZone = zone;
  if (draft.presenceEnabled !== base.presenceEnabled || blankToNull(draft.presenceMessage) !== blankToNull(base.presenceMessage)) {
    patch.presence = {};
    if (draft.presenceEnabled !== base.presenceEnabled) patch.presence.enabled = draft.presenceEnabled;
    if (blankToNull(draft.presenceMessage) !== blankToNull(base.presenceMessage)) {
      patch.presence.message = blankToNull(draft.presenceMessage);
    }
  }
  if (draft.giftsMoney !== base.giftsMoney || draft.giftsPhysical !== base.giftsPhysical) {
    patch.gifts = {};
    if (draft.giftsMoney !== base.giftsMoney) patch.gifts.money = draft.giftsMoney;
    if (draft.giftsPhysical !== base.giftsPhysical) patch.gifts.physical = draft.giftsPhysical;
  }
  if (Object.keys(patch).length > 0 && base.timeZone !== canonicalTimeZone(base.timeZone)) patch.timeZone = zone;
  return patch;
}
