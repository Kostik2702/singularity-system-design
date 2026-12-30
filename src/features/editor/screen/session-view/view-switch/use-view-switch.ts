import { useCallback, useEffect, useRef, useState } from 'react';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { DOC_PART } from '@/common/constants/model/doc-part';
import type { Viewport } from '@/common/types/canvas/canvas-api';
import type {
  EditorView,
  ViewSwitchInput,
  ViewSwitchState,
} from '@/common/types/features/editor/screen/session-view';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { useReversalGate } from '@/features/editor/screen/use-session-commands';
import { afterPaint, enterContracts, leaveContracts } from './view-turns';

export function useViewSwitch({ model, session, onContracts }: ViewSwitchInput) {
  const [switchState, setState] = useState<ViewSwitchState>({
    view: { kind: DOC_PART.schema },
    shouldHoldSheet: false,
    returnViewport: null,
    returns: 0,
  });
  // Above both views: the sheet is taken down under the contracts view while a reversal may still
  // wait
  const reversal = useReversalGate();
  const current = useRef<EditorView>(switchState.view);
  const isEntering = useRef(false);

  useEffect(() => {
    if (!switchState.shouldHoldSheet) {
      return;
    }

    return afterPaint(() => setState((previous) => ({ ...previous, shouldHoldSheet: false })));
  }, [switchState.shouldHoldSheet]);

  const exit = useCallback(
    () => leaveContracts({ session, onContracts, current, setState }),
    [session, onContracts],
  );
  const enter = useCallback(
    (selection: ContractSelection, viewport: Viewport) => {
      const context = { session, model, onContracts, current, isEntering, setState };

      enterContracts(context, selection, viewport);
    },
    [session, model, onContracts],
  );
  const select = useCallback((next: ContractSelection) => {
    current.current = { kind: DOC_PART.contracts, selection: next };
    setState((previous) => ({ ...previous, view: { kind: DOC_PART.contracts, selection: next } }));
  }, []);
  const reportFailure = useCallback(() => {
    exit();
    model.report({ kind: NOTICE_KIND.viewFailed });
  }, [exit, model]);

  return { switchState, reversal, enter, exit, select, reportFailure };
}
