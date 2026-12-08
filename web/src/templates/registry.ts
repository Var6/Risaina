import { classicManifest } from './classic/manifest';
import type { TemplateManifest } from './types';

/**
 * Every template the website knows (decisions D2 and D3). The server keeps its own list
 * (backend/src/modules/celebrations/templates.ts, also GET /templates); adding a template means a folder
 * here with a manifest and a component, a line below and in index.tsx, and a line on the server.
 * Nothing in the database changes.
 */
export const TEMPLATE_MANIFESTS: readonly TemplateManifest[] = [classicManifest as TemplateManifest];

export const DEFAULT_TEMPLATE_ID = 'classic';

/** The template for an id; an unknown id (an older website, a removed template) gets the default. */
export function getManifest(templateId: string | null | undefined): TemplateManifest {
  return (
    TEMPLATE_MANIFESTS.find((m) => m.id === templateId) ??
    TEMPLATE_MANIFESTS.find((m) => m.id === DEFAULT_TEMPLATE_ID) ??
    TEMPLATE_MANIFESTS[0]
  );
}

/** Templates a couple can pick today. Premium ones stay out until their "Coming soon" previews (stage 11). */
export function selectableTemplates(): TemplateManifest[] {
  return TEMPLATE_MANIFESTS.filter((m) => m.tier === 'free');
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
