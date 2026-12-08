import { z } from 'zod';
import type { TemplateManifest } from '../types';
import { CLASSIC_PALETTES } from './palettes';

/** Must match CLASSIC_ACCENTS in backend/src/modules/celebrations/templates.ts (tests/templates.test.ts checks). */
export const CLASSIC_ACCENTS = ['rose', 'marigold', 'emerald', 'royal', 'plum', 'slate'] as const;
export const CLASSIC_HEADING_STYLES = ['serif', 'sans'] as const;

export const classicSettingsSchema = z.looseObject({
  accent: z.enum(CLASSIC_ACCENTS).optional(),
  headingStyle: z.enum(CLASSIC_HEADING_STYLES).optional(),
  showCountdown: z.boolean().optional(),
  showSchedule: z.boolean().optional(),
});

export interface ClassicSettings extends Record<string, unknown> {
  accent: (typeof CLASSIC_ACCENTS)[number];
  headingStyle: (typeof CLASSIC_HEADING_STYLES)[number];
  showCountdown: boolean;
  showSchedule: boolean;
}

const ACCENT_LABELS: Record<(typeof CLASSIC_ACCENTS)[number], string> = {
  rose: 'Rose',
  marigold: 'Marigold',
  emerald: 'Emerald',
  royal: 'Royal blue',
  plum: 'Plum',
  slate: 'Slate',
};

/**
 * The placeholder default template (D3). The owner's reference design replaces its look later; it keeps the
 * id `classic`, so stored sites need no change.
 */
export const classicManifest: TemplateManifest<ClassicSettings> = {
  id: 'classic',
  name: 'Classic',
  tier: 'free',
  description: 'A simple, elegant invitation: your names, your story and every event. A placeholder while the full design is on its way.',
  defaults: {
    accent: 'rose',
    headingStyle: 'serif',
    showCountdown: true,
    showSchedule: true,
  },
  settingsSchema: classicSettingsSchema,
  thumbnail: { background: CLASSIC_PALETTES.rose.bg, ink: CLASSIC_PALETTES.rose.primary, accent: CLASSIC_PALETTES.rose.glow },
  controls: [
    {
      kind: 'swatches',
      key: 'accent',
      label: 'Accent colour',
      options: CLASSIC_ACCENTS.map((value) => ({ value, label: ACCENT_LABELS[value], color: CLASSIC_PALETTES[value].primary })),
    },
    {
      kind: 'choice',
      key: 'headingStyle',
      label: 'Heading style',
      options: [
        { value: 'serif', label: 'Serif', hint: 'Classic and romantic' },
        { value: 'sans', label: 'Sans', hint: 'Clean and modern' },
      ],
    },
    { kind: 'switch', key: 'showCountdown', label: 'Show the countdown', hint: '“38 days to go” under your names.' },
    { kind: 'switch', key: 'showSchedule', label: 'Show each event’s schedule', hint: 'The timings you added to an event.' },
  ],
};
