import { z } from 'zod';
import { errors } from '../../lib/errors.js';

/**
 * The templates a celebration can use (decision D2/D3). The database stores only `templateId` and
 * `templateSettings`; the website renders them. Premium templates are shown as "Coming soon"
 * previews and cannot be selected, so only free ones pass the API. Adding a template is a change
 * here and in the website's registry (`web/src/templates/`), never in the database.
 *
 * Each template may carry a Zod `settingsSchema` for the keys it knows. It is checked on PATCH when
 * the effective template (the patched id, or the current one) is that template:
 * - every known key is optional (the website falls back to the template's defaults);
 * - a known key with a wrong value is 400 validation_failed, path `/templateSettings/<key>`;
 * - unknown keys are kept, so an older server never rejects settings from a newer website.
 * The generic size, depth and key bounds of `templateSettings` (schemas.ts) always apply as well.
 */
export interface TemplateInfo {
  id: string;
  tier: 'free' | 'premium';
  /** Known keys only; must keep unknown keys (`z.looseObject`). */
  settingsSchema?: z.ZodType<Record<string, unknown>>;
}

/** The classic accents. Keep in step with `web/src/templates/classic/manifest.ts`. */
export const CLASSIC_ACCENTS = ['rose', 'marigold', 'emerald', 'royal', 'plum', 'slate'] as const;
export const CLASSIC_HEADING_STYLES = ['serif', 'sans'] as const;

export const ClassicSettings = z.looseObject({
  accent: z.enum(CLASSIC_ACCENTS).optional(),
  headingStyle: z.enum(CLASSIC_HEADING_STYLES).optional(),
  showCountdown: z.boolean().optional(),
  showSchedule: z.boolean().optional(),
});

export const TEMPLATES: readonly TemplateInfo[] = [
  // Placeholder default until the owner's reference design lands (D3).
  { id: 'classic', tier: 'free', settingsSchema: ClassicSettings },
  // Stage 11: "Coming soon" previews, same ids as the website's registry. No settings schema.
  { id: 'heritage', tier: 'premium' },
  { id: 'garden', tier: 'premium' },
  { id: 'minimal', tier: 'premium' },
];

/** The ids a celebration can be set to (free templates). */
export const TEMPLATE_IDS: readonly string[] = TEMPLATES.filter((t) => t.tier === 'free').map((t) => t.id);

export function isSelectableTemplate(id: string): boolean {
  return TEMPLATES.some((t) => t.id === id && t.tier === 'free');
}

/** Any id of the registry, selectable or not. Anything else is 400 validation_failed. */
export function isKnownTemplate(id: string): boolean {
  return TEMPLATES.some((t) => t.id === id);
}

/** Throws 409 template_coming_soon for a premium template. Callers check `isKnownTemplate` first. */
export function assertSelectableTemplate(id: string): void {
  if (!isSelectableTemplate(id)) throw errors.templateComingSoon();
}

export function findTemplate(id: string): TemplateInfo | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

export interface TemplateListItem {
  id: string;
  tier: 'free' | 'premium';
  selectable: boolean;
  comingSoon: boolean;
}

/** `GET /templates`: what this server knows; premium ones are "Coming soon" and not selectable. */
export function templateList(): { items: TemplateListItem[] } {
  return {
    items: TEMPLATES.map((t) => {
      const selectable = isSelectableTemplate(t.id);
      return { id: t.id, tier: t.tier, selectable, comingSoon: !selectable };
    }),
  };
}

export interface SettingsIssue {
  path: string;
  message: string;
}

/**
 * Checks `settings` against the template's schema. Returns the issues (empty when fine, when the
 * template has no schema, or when the id is unknown: the generic bounds still apply then).
 */
export function templateSettingsIssues(
  templateId: string,
  settings: Record<string, unknown>,
): SettingsIssue[] {
  const schema = findTemplate(templateId)?.settingsSchema;
  if (!schema) return [];
  const result = schema.safeParse(settings);
  if (result.success) return [];
  return result.error.issues.map((issue) => ({
    path: `/templateSettings${issue.path.map((p) => `/${String(p)}`).join('')}`,
    message: issue.message,
  }));
}
