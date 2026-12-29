import { useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { ActionButtonProps } from '@/common/types/features/contracts/status-line';
import { Button } from '@/ui/components/button';

export function ActionButton({ action, onRun, onFocusLost }: ActionButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const lost = useEffectEvent(() => onFocusLost(action));

  // The button leaves with the announcement, and the focus on it would fall to `body`.
  useLayoutEffect(() => {
    const button = ref.current;

    return () => {
      if (document.activeElement === button) {
        lost();
      }
    };
  }, []);

  return (
    <Button ref={ref} size="xs" variant="quiet" onClick={() => onRun(action)}>
      {action.label}
    </Button>
  );
}
