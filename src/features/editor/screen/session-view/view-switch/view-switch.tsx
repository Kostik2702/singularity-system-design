import type {
  SessionHost,
  SessionViewProps,
} from '@/common/types/features/editor/screen/session-view';
import { ContractsPane } from './contracts-pane';
import { SheetPane } from './sheet-pane';
import { useViewSwitch } from './use-view-switch';

/**
 * The sheet and its provider live only in the schema branch. The state of the switch belongs to the
 * subtree of the session, so another schema starts from the schema view.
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
