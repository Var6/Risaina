import { z } from 'zod';
import type { TemplateManifest } from '../types';

/**
 * Minimal (stage 11): a premium design shown only as a "Coming soon" preview (decision D2). No settings yet, and
 * the server refuses it as a templateId (409 template_coming_soon).
 */
export const minimalManifest: TemplateManifest = {
  id: 'minimal',
  name: 'Minimal',
  tier: 'premium',
  description: 'Modern and editorial: large type, quiet colour and plenty of white space.',
  defaults: {},
  settingsSchema: z.looseObject({}),
  thumbnail: { background: '#ffffff', ink: '#111111', accent: '#d9d4cc' },
  controls: [],
};
