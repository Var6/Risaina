import { z } from 'zod';
import type { TemplateManifest } from '../types';

/**
 * Garden (stage 11): a premium design shown only as a "Coming soon" preview (decision D2). No settings yet, and
 * the server refuses it as a templateId (409 template_coming_soon).
 */
export const gardenManifest: TemplateManifest = {
  id: 'garden',
  name: 'Garden',
  tier: 'premium',
  description: 'Soft pastels and hand-drawn flowers, light and romantic.',
  defaults: {},
  settingsSchema: z.looseObject({}),
  thumbnail: { background: '#fbf6f1', ink: '#4f6b52', accent: '#f2c4cc' },
  controls: [],
};
