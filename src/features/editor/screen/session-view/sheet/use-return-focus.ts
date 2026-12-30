import { useEffect } from 'react';

/** The button that led to the contracts view takes the focus on the way back. */
export function useReturnFocus(returns: number) {
  useEffect(() => {
    if (returns === 0) {
      return;
    }

    document.querySelector<HTMLElement>('[data-testid="contracts-entry"]')?.focus();
  }, [returns]);
}
