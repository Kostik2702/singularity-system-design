import type { CopyButtonProps } from '@/common/types/ui/components/code-block';
import { Button } from '@/ui/components/button';

export function CopyButton({ copyLabel, copyName, feedback, message, onClick }: CopyButtonProps) {
  if (!copyLabel) {
    return null;
  }

  return (
    <span aria-live="polite" className="inline-flex">
      <Button
        variant="quiet"
        size="xs"
        onClick={onClick}
        aria-label={feedback === null ? copyName : undefined}
      >
        {message ?? copyLabel}
      </Button>
    </span>
  );
}
