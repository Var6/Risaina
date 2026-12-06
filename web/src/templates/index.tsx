import type { InvitationView } from '@/lib/invitation';
import { ClassicTemplate } from './classic/ClassicTemplate';

/**
 * Invitation templates by id. A template is a pure component of one InvitationView (decision D3); the
 * database stores only `templateId` and `templateSettings`. Stage 4 adds the real default design and a
 * manifest (name, tier, preview); until then every id renders the placeholder.
 */
export const TEMPLATE_IDS = ['classic'] as const;

/** Renders the celebration's template for this view. */
export function Invitation({ view }: { view: InvitationView }) {
  switch (view.templateId) {
    case 'classic':
    default:
      return <ClassicTemplate view={view} />;
  }
}
