import { useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { ActionButtonProps } from '../../../common/types/features/contracts/status-line';
import { Button } from '../../../ui/components/button';

export function ActionButton({ action, onRun, onFocusLost }: ActionButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const lost = useEffectEvent(() => onFocusLost(action));

  // Кнопка исчезает вместе с объявлением; фокус, стоявший на ней, иначе уходит на body (SSD-808, G-12).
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
