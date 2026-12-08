import type { ComponentType } from 'react';
import { GardenTemplate } from './garden/GardenTemplate';
import { HeritageTemplate } from './heritage/HeritageTemplate';
import { MinimalTemplate } from './minimal/MinimalTemplate';
import type { TemplateProps } from './types';

/**
 * The premium designs' preview-only components (stage 11, "Coming soon"). Kept apart from index.tsx on purpose:
 * `<Invitation>` renders real sites and can never reach these. Only the sample page (/templates/{id}) uses them,
 * with the sample couple from sample.ts.
 */
const PREVIEWS: Record<string, ComponentType<TemplateProps>> = {
  heritage: HeritageTemplate,
  garden: GardenTemplate,
  minimal: MinimalTemplate,
};

export function hasComingSoonPreview(templateId: string): boolean {
  return Object.hasOwn(PREVIEWS, templateId);
}

/** Renders a premium design with the given (sample) view; nothing for any other id. */
export function ComingSoonPreview({ templateId, view, embedded = false }: TemplateProps & { templateId: string }) {
  const Preview = hasComingSoonPreview(templateId) ? PREVIEWS[templateId] : null;
  return Preview ? <Preview view={view} embedded={embedded} /> : null;
}
