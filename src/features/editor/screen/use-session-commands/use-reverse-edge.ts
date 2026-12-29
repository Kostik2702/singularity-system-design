import { useCallback, useEffect, useRef } from 'react';
import type { ReverseEdgeHookInput } from '../../../../common/types/features/editor/session-commands';
import { startReversal } from './reverse-edge';
import { useReversalGate } from './use-reversal-gate';

/**
 * The reversal waits for the contracts: the whole screen is busy with it, whichever edge is selected.
 * A result after the sheet is gone is not told.
 */
export function useReverseEdge({ session, report, reversal }: ReverseEdgeHookInput) {
  const { store } = session;
  const ownGate = useReversalGate();
  const { pending: isReversePending, isHeld, hold } = reversal ?? ownGate;
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;

    return () => {
      isMounted.current = false;
    };
  }, []);

  const reverseEdge = useCallback(
    (id: string) => startReversal({ store, session, report, isHeld, hold, isMounted }, id),
    [store, session, report, isHeld, hold],
  );

  return { reverseEdge, reversePending: isReversePending, isHeld };
}
