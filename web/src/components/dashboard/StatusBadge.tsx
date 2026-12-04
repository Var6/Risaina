import type { CelebrationStatus } from '@/lib/types';

const TEXT: Record<CelebrationStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  archived: 'Archived',
};

export function StatusBadge({ status }: { status: CelebrationStatus }) {
  return (
    <span className={`badge badge-${status}`}>
      <span aria-hidden="true">{status === 'published' ? '●' : '○'}</span>
      {TEXT[status] ?? status}
    </span>
  );
}
