import { useCallback, useRef, useState } from 'react';
import type { ReversalGate } from '@/common/types/features/editor/screen/session-commands';

export function useReversalGate(): ReversalGate {
  const isHeldRef = useRef(false);
  const [isPending, setPending] = useState(false);
  const isHeld = useCallback(() => isHeldRef.current, []);
  const hold = useCallback((isNextHeld: boolean) => {
    isHeldRef.current = isNextHeld;
    setPending(isNextHeld);
  }, []);

  return { isPending, isHeld, hold };
}
