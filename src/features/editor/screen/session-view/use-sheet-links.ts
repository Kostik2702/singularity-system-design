import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { SheetLinksInput } from '../../../../common/types/features/editor/session-view';
import type { ContractSelection } from '../../../../common/types/model/contracts/selection';

/**
 * What ties the sheet to what stands outside it: the palette of the column, the types chosen while it was away,
 * the way into the contracts view. Returns the handler that opens the contracts.
 */
export function useSheetLinks(input: SheetLinksInput) {
  const { canvas, onEnterContracts, addNode, addRef } = input;
  const { isModelBusy, takeLater, sessionKey } = input;
  // The handler keeps its identity: the inspector is memoised on it.
  const latest = useRef({ canvas, onEnterContracts, addNode });

  useEffect(() => {
    latest.current = { canvas, onEnterContracts, addNode };
  });
  // the palette stands above the key: it adds to the sheet that is open at the moment of the press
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

  // the types of the palette chosen while this schema was being created or renamed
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
