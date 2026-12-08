import type { ComponentType } from 'react';
import { ClassicTemplate } from './classic/ClassicTemplate';
import { getManifest } from './registry';
import type { TemplateProps } from './types';

/**
 * Invitation templates by id (decision D3). A template is a pure component of one InvitationView; the database
 * stores only `templateId` and `templateSettings`. The manifests (name, tier, defaults, settings) are in
 * registry.ts; this file only maps an id to its component. Templates stay client-renderable: Dashboard → Design
 * renders them in the browser as a live preview.
 */
const COMPONENTS: Record<string, ComponentType<TemplateProps>> = {
  classic: ClassicTemplate,
};

/**
 * Renders the celebration's template; an unknown id falls back to the default template, and so does a premium id
 * (stage 11): the "Coming soon" designs live in previews.tsx and never render a real site.
 */
export function Invitation({ view, embedded = false }: TemplateProps) {
  const Template = COMPONENTS[getManifest(view.templateId).id] ?? ClassicTemplate;
  return <Template view={view} embedded={embedded} />;
}
