import { classicManifest } from './classic/manifest';
import { gardenManifest } from './garden/manifest';
import { heritageManifest } from './heritage/manifest';
import { minimalManifest } from './minimal/manifest';
import type { TemplateManifest } from './types';

/**
 * Every template the website knows (decisions D2 and D3). The server keeps its own list
 * (backend/src/modules/celebrations/templates.ts, also GET /templates); adding a template means a folder
 * here with a manifest and a component, a line below and in index.tsx, and a line on the server.
 * Nothing in the database changes.
 *
 * Premium templates (stage 11) are "Coming soon" previews: Dashboard → Design shows them with a lock, and each has
 * a sample page (/templates/{id}). They are never selectable and never render a real site.
 */
export const TEMPLATE_MANIFESTS: readonly TemplateManifest[] = [
  classicManifest as TemplateManifest,
  heritageManifest,
  gardenManifest,
  minimalManifest,
];

export const DEFAULT_TEMPLATE_ID = 'classic';

const FREE_MANIFESTS = TEMPLATE_MANIFESTS.filter((m) => m.tier === 'free');

/**
 * The template a real site renders with. An unknown id (an older website, a removed template) gets the default,
 * and so does a premium id: a stored premium id never resolves to a premium design.
 */
export function getManifest(templateId: string | null | undefined): TemplateManifest {
  return (
    FREE_MANIFESTS.find((m) => m.id === templateId) ??
    FREE_MANIFESTS.find((m) => m.id === DEFAULT_TEMPLATE_ID) ??
    FREE_MANIFESTS[0]
  );
}

/** Templates a couple can pick today: the free ones. */
export function selectableTemplates(): TemplateManifest[] {
  return [...FREE_MANIFESTS];
}

export function isSelectableTemplate(templateId: unknown): templateId is string {
  return typeof templateId === 'string' && FREE_MANIFESTS.some((m) => m.id === templateId);
}

/** The premium designs, shown as locked "Coming soon" previews (stage 11). */
export function comingSoonTemplates(): TemplateManifest[] {
  return TEMPLATE_MANIFESTS.filter((m) => m.tier === 'premium');
}

/** A premium design's manifest for its sample page, or null for a free or unknown id. */
export function comingSoonManifest(templateId: string | null | undefined): TemplateManifest | null {
  return comingSoonTemplates().find((m) => m.id === templateId) ?? null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The settings a template renders with: the stored values over the template's defaults, key by key. A value
 * the template doesn't accept falls back to its default and unknown keys are left out, so a bad or newer
 * stored value never breaks a page. Never throws.
 */
export function resolveSettings(templateId: string | null | undefined, raw: unknown): Record<string, unknown> {
  const manifest = getManifest(templateId);
  const out: Record<string, unknown> = { ...manifest.defaults };
  if (!isPlainObject(raw)) return out;
  const shape = manifest.settingsSchema.shape as Record<string, { safeParse(v: unknown): { success: boolean; data?: unknown } }>;
  for (const key of Object.keys(manifest.defaults)) {
    try {
      if (!Object.hasOwn(raw, key)) continue;
      const value = raw[key];
      if (value === undefined) continue;
      const parsed = shape[key]?.safeParse(value);
      if (parsed?.success && parsed.data !== undefined) out[key] = parsed.data;
    } catch {
      // A value that can't even be read keeps the default.
    }
  }
  return out;
}
