import type {
  SessionHost,
  SessionViewProps,
} from '../../../../common/types/features/editor/session-view';
import { ContractsPane } from './contracts-pane';
import { SheetPane } from './sheet-pane';
import { useViewSwitch } from './use-view-switch';

/**
 * One session, two views. The sheet and its provider live only in the schema branch; the contracts branch
 * has none (FR-123). The state of the switch is the React state of the subtree of the session: a switch of
 * the schema starts again from the schema view (FR-09).
 */
export function ViewSwitch(props: SessionViewProps & SessionHost) {
  const { switchState, reversal, enter, exit, select, reportFailure } = useViewSwitch(props);

  return (
    <>
      <SheetPane
        {...props}
        switchState={switchState}
        onEnterContracts={enter}
        reversal={reversal}
      />
      <ContractsPane
        {...props}
        view={switchState.view}
        onFailed={reportFailure}
        onSelectionChange={select}
        onExit={exit}
        reversal={reversal}
      />
    </>
  );
}
