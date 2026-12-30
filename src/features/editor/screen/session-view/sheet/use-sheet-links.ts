import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { SheetLinksInput } from '@/common/types/features/editor/screen/session-view';
import type { ContractSelection } from '@/common/types/model/contracts/selection';

/** Returns the handler that opens the contracts. */
export function useSheetLinks(input: SheetLinksInput) {
  const { canvas, onEnterContracts, addNode, addRef } = input;
  const { isModelBusy, takeLater, sessionKey } = input;
  // The handler keeps its identity: the inspector is memoised on it.
  const latest = useRef({ canvas, onEnterContracts, addNode });

  useEffect(() => {
    latest.current = { canvas, onEnterContracts, addNode };
  });

  // The palette stands above the key: it adds to the sheet that is open at the moment of the press
  useLayoutEffect(() => {
    addRef.current = addNode;

    return () => {
      addRef.current = null;
    };
  });

  const openContracts = useCallback(
    (selection: ContractSelection) =>
      latest.current.onEnterContracts(selection, latest.current.canvas.getViewport()),
    [],
  );

  // The types of the palette chosen while this schema was being created or renamed
  useEffect(() => {
    if (isModelBusy) {
      return;
    }

    for (const { type, at } of takeLater?.(sessionKey) ?? []) {
      latest.current.addNode(type, at);
    }
  }, [isModelBusy, takeLater, sessionKey]);

  return openContracts;
}
