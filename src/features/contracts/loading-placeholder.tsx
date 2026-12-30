import { useEffect, useState } from 'react';
import type { LoadingPlaceholderProps } from '@/common/types/features/contracts/loading-placeholder';
import { Icon } from '@/ui/components/icon';

/** The placeholder shows only for a slow read, so that a fast one does not flash. */
export const PLACEHOLDER_DELAY_MS = 150;

export function LoadingPlaceholder({ t }: LoadingPlaceholderProps) {
  const [isShown, setShown] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setShown(true), PLACEHOLDER_DELAY_MS);

    return () => clearTimeout(id);
  }, []);

  if (!isShown) {
    return null;
  }

  return (
    <div data-testid="contracts-placeholder" className="flex flex-col gap-2">
      <p className="m-0 flex items-center gap-2 text-body text-muted">
        <Icon name="contracts" />
        {t('loading')}
      </p>
      {[0, 1, 2].map((i) => (
        <div key={i} aria-hidden="true" className="h-19 rounded-md bg-field" />
      ))}
    </div>
  );
}
