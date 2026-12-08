import { z } from 'zod';
import type { TemplateManifest } from '../types';

/**
 * Heritage (stage 11): a premium design shown only as a "Coming soon" preview (decision D2). No settings yet, and
 * the server refuses it as a templateId (409 template_coming_soon).
 */
export const heritageManifest: TemplateManifest = {
  id: 'heritage',
  name: 'Heritage',
  tier: 'premium',
  description: 'Deep maroon and gold with ornamental borders, for a traditional Indian wedding.',
  defaults: {},
  settingsSchema: z.looseObject({}),
  thumbnail: { background: '#5a0f1f', ink: '#f3d9a4', accent: '#c99a3e' },
  controls: [],
};
