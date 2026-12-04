/**
 * The templates a celebration can use (decision D2/D3). The database stores only `templateId` and
 * `templateSettings`; the website renders them. Premium templates are shown as "Coming soon"
 * previews and cannot be selected, so only free ones pass the API. Adding a template is a change
 * here and in the website's registry, never in the database.
 */
export interface TemplateInfo {
  id: string;
  tier: 'free' | 'premium';
}

export const TEMPLATES: readonly TemplateInfo[] = [
  // Placeholder default until the owner's reference design lands (D3).
  { id: 'classic', tier: 'free' },
];

export const TEMPLATE_IDS: readonly string[] = TEMPLATES.filter((t) => t.tier === 'free').map((t) => t.id);

export function isSelectableTemplate(id: string): boolean {
  return TEMPLATES.some((t) => t.id === id && t.tier === 'free');
}
