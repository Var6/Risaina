import { getManifest, isSelectableTemplate, resolveSettings } from '@/templates/registry';
import type { Celebration } from './types';

/**
 * Dashboard → Design's state, kept apart from the component so it can be tested. The draft holds only what
 * the couple chose (plus keys a newer website stored, which are kept); the controls show the resolved
 * values, so a key never set keeps following the template's default.
 */
export interface DesignValues {
  templateId: string;
  settings: Record<string, unknown>;
}

export const DESIGN_INVALID_TEXT = 'That design choice isn’t available any more. Please pick another option and save again.';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Stored settings without known keys holding values the template doesn't accept; unknown keys are kept. */
export function sanitizeSettings(templateId: string, raw: unknown): Record<string, unknown> {
  if (!isPlainObject(raw)) return {};
  const manifest = getManifest(templateId);
  const resolved = resolveSettings(templateId, raw);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (Object.hasOwn(manifest.defaults, key) && !same(resolved[key], value)) continue;
    out[key] = value;
  }
  return out;
}

export function designOf(c: Pick<Celebration, 'templateId' | 'templateSettings'>): DesignValues {
  const templateId = getManifest(c.templateId).id;
  return { templateId, settings: sanitizeSettings(templateId, c.templateSettings) };
}

/** What each control shows. */
export function shownSettings(values: DesignValues): Record<string, unknown> {
  return resolveSettings(values.templateId, values.settings);
}

export function setSetting(values: DesignValues, key: string, value: unknown): DesignValues {
  return { ...values, settings: { ...values.settings, [key]: value } };
}

/**
 * Picking another template starts from its defaults; keys it doesn't know are kept. A template that can't be picked
 * (a premium "Coming soon" design, or an unknown id) changes nothing.
 */
export function setTemplate(values: DesignValues, templateId: string): DesignValues {
  if (templateId === values.templateId || !isSelectableTemplate(templateId)) return values;
  return { templateId, settings: sanitizeSettings(templateId, values.settings) };
}

function keysOf(...objects: Record<string, unknown>[]): string[] {
  return [...new Set(objects.flatMap((o) => Object.keys(o)))];
}

/** Has anything changed from what is saved? Compares what guests would see plus any stored extra keys. */
export function isDesignDirty(draft: DesignValues, base: DesignValues): boolean {
  if (draft.templateId !== base.templateId) return true;
  const a = { ...draft.settings, ...shownSettings(draft) };
  const b = { ...base.settings, ...shownSettings(base) };
  return keysOf(a, b).some((key) => !same(a[key], b[key]));
}

/**
 * After a version conflict (or newer data from the server): the server's values for everything the couple
 * didn't touch, their choices for the rest.
 */
export function rebaseDesign(draft: DesignValues, oldBase: DesignValues, newBase: DesignValues): DesignValues {
  const templateId = draft.templateId !== oldBase.templateId ? draft.templateId : newBase.templateId;
  const settings: Record<string, unknown> = { ...newBase.settings };
  for (const key of keysOf(draft.settings, oldBase.settings)) {
    if (same(draft.settings[key], oldBase.settings[key])) continue;
    if (key in draft.settings) settings[key] = draft.settings[key];
    else delete settings[key];
  }
  return { templateId, settings: sanitizeSettings(templateId, settings) };
}

/** Why a design can't be saved, or null. The server checks the same rules (400 validation_failed). */
export function designProblem(templateId: unknown, settings: unknown): 'template' | 'settings' | null {
  if (!isSelectableTemplate(templateId)) return 'template';
  if (!isPlainObject(settings)) return 'settings';
  return getManifest(templateId).settingsSchema.safeParse(settings).success ? null : 'settings';
}
