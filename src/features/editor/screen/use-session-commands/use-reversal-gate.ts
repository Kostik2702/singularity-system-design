import { useCallback, useRef, useState } from 'react';
import type { ReversalGate } from '../../../../common/types/features/editor/session-commands';

export function useReversalGate(): ReversalGate {
  const held = useRef(false);
  const [isPending, setPending] = useState(false);
  const isHeld = useCallback(() => held.current, []);
  const hold = useCallback((isNextHeld: boolean) => {
    held.current = isNextHeld;
    setPending(isNextHeld);
  }, []);

  return { pending: isPending, isHeld, hold };
}
