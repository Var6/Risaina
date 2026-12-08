import type { z } from 'zod';
import type { InvitationView } from '@/lib/invitation';

/**
 * What a template declares about itself (decisions D2 and D3). Pure data: no components, no styles, so the
 * registry can be read anywhere (server, browser, tests) and a template can be swapped without touching
 * the database or any page.
 */
export type TemplateTier = 'free' | 'premium';

/** A control in Dashboard → Design for one settings key. */
export type DesignControl =
  | {
      kind: 'swatches';
      key: string;
      label: string;
      hint?: string;
      options: ReadonlyArray<{ value: string; label: string; color: string }>;
    }
  | {
      kind: 'choice';
      key: string;
      label: string;
      hint?: string;
      options: ReadonlyArray<{ value: string; label: string; hint?: string }>;
    }
  | { kind: 'switch'; key: string; label: string; hint?: string };

export interface TemplateManifest<S extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  name: string;
  tier: TemplateTier;
  description: string;
  /** Every setting the template understands, at its default. */
  defaults: S;
  /**
   * The known keys, each optional, unknown keys kept (`z.looseObject`). Must accept the same values as the
   * server's schema in backend/src/modules/celebrations/templates.ts.
   */
  settingsSchema: z.ZodObject;
  /** The controls Dashboard → Design shows, in order. */
  controls: readonly DesignControl[];
  /**
   * The colours of the small card the template picker draws for it (stage 11). Drawn in CSS, never an image.
   */
  thumbnail: { background: string; ink: string; accent: string };
}

/** Every template component takes the one InvitationView. `embedded` is set in the dashboard's live preview. */
export interface TemplateProps {
  view: InvitationView;
  embedded?: boolean;
}
