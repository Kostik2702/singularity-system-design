import type { TrailCrumbProps } from '@/common/types/features/editor/top-bar';
import { Button } from '@/ui/components/button';
import { joinClassNames } from '@/ui/components/styles';

export function TrailCrumb({ item, isCurrent }: TrailCrumbProps) {
  if (item.onActivate === undefined) {
    return (
      <span
        className={joinClassNames(
          'min-w-0 truncate font-semibold',
          item.isMonospace && 'font-mono',
        )}
        title={item.label}
        aria-current={isCurrent ? 'page' : undefined}
      >
        {item.label}
      </span>
    );
  }

  return (
    <Button variant="quiet" className="min-w-0 shrink! font-semibold" onClick={item.onActivate}>
      <span className="min-w-0 truncate" title={item.label}>
        {item.label}
      </span>
    </Button>
  );
}
