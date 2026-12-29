import { useEffect } from 'react';

/** Back from the contracts view: the button that led there takes the focus (FR-119). */
export function useReturnFocus(returns: number) {
  useEffect(() => {
    if (returns === 0) {
      return;
    }

    document.querySelector<HTMLElement>('[data-testid="contracts-entry"]')?.focus();
  }, [returns]);
}
