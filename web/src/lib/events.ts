/** Event kinds offered in the dashboard. The server accepts any kind string; these are the presets. */
export interface EventKindPreset {
  kind: string;
  label: string;
  emoji: string;
  /** Title prefilled when the kind is picked. */
  title: string;
}

export const EVENT_KINDS: readonly EventKindPreset[] = [
  { kind: 'engagement', label: 'Engagement', emoji: '💍', title: 'Engagement' },
  { kind: 'haldi', label: 'Haldi', emoji: '🌼', title: 'Haldi' },
  { kind: 'mehendi', label: 'Mehendi', emoji: '🌿', title: 'Mehendi' },
  { kind: 'sangeet', label: 'Sangeet', emoji: '🎶', title: 'Sangeet' },
  { kind: 'wedding', label: 'Wedding', emoji: '💒', title: 'Wedding' },
  { kind: 'reception', label: 'Reception', emoji: '🥂', title: 'Reception' },
  { kind: 'anniversary', label: 'Anniversary', emoji: '💞', title: 'Anniversary' },
  { kind: 'honeymoon', label: 'Honeymoon celebration', emoji: '✈️', title: 'Honeymoon celebration' },
  { kind: 'custom', label: 'Custom', emoji: '✨', title: '' },
];

export function kindPreset(kind: string): EventKindPreset {
  return EVENT_KINDS.find((k) => k.kind === kind) ?? EVENT_KINDS[EVENT_KINDS.length - 1];
}

export function kindEmoji(kind: string): string {
  return kindPreset(kind).emoji;
}

export function kindLabel(kind: string): string {
  const preset = EVENT_KINDS.find((k) => k.kind === kind);
  return preset ? preset.label : kind.charAt(0).toUpperCase() + kind.slice(1);
}

/** Limits from the contract, used for maxLength on inputs. */
export const LIMITS = {
  title: 120,
  name: 60,
  story: 4000,
  description: 4000,
  venue: 300,
  mapUrl: 2000,
  dressCode: 300,
  scheduleRows: 30,
  scheduleTitle: 120,
  scheduleNote: 500,
  eventsPerCelebration: 30,
  celebrationsPerOwner: 20,
  presenceMessage: 500,
} as const;

/** The API's kind rule: lowercase letters, digits and _, starting with a letter, 1–32 long. */
export const KIND_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

/** The only template while the reference design is on its way (D2/D3); the API accepts nothing else. */
export const DEFAULT_TEMPLATE_ID = 'classic';
