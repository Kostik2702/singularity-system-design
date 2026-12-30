import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  NextSchemaAsk,
  SchemaHoldsOptions,
} from '@/common/types/features/editor/left-panel/new-schema';

export function useSchemaHolds({
  isCreating,
  hasHeldRow,
  holdFirst,
  holdOpen,
}: SchemaHoldsOptions): NextSchemaAsk {
  const isBusy = isCreating || hasHeldRow;

  useEffect(() => (isBusy ? holdFirst?.() : undefined), [isBusy, holdFirst]);

  // "+" pressed while a schema is being created: its field opens after that, unless something else
  // is chosen
  const [hasAskedNext, setAskedNext] = useState(false);
  const isNextWanted = useRef(false);
  const askNext = useCallback((isWanted: boolean) => {
    isNextWanted.current = isWanted;
    setAskedNext(isWanted);
  }, []);
  const isOpenHeld = hasHeldRow || hasAskedNext;

  useEffect(() => {
    function dropNext(isClosing?: true) {
      // The close may come before the creation has decided: the second "+" keeps its hold till then
      if (isClosing) {
        isNextWanted.current = false;
      } else {
        askNext(false);
      }
    }

    return isOpenHeld ? holdOpen?.(dropNext) : undefined;
  }, [isOpenHeld, holdOpen, askNext]);

  return { isNextWanted, askNext };
}
