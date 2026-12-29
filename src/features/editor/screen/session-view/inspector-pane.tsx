import { memo, useSyncExternalStore } from 'react';
import { CONTRACTS_PHASE } from '../../../../common/constants/editor/contracts-phase';
import { CONTRACTS_READ_FAILURE } from '../../../../common/constants/editor/contracts-read-failure';
import type { EditorState } from '../../../../common/types/editor/store';
import type { ContractsEntryBlocked } from '../../../../common/types/features/editor/contracts-entry';
import type { InspectorPaneProps } from '../../../../common/types/features/editor/session-view';
import { Inspector, useInspectorView } from '../../inspector';

/** ux.md 2.5: "!" in `danger`, in `warning` for a file of a newer version; the number is back once the phase is not `blocked`. */
function blockedOf(state: EditorState): ContractsEntryBlocked {
  if (state.contracts.kind !== CONTRACTS_PHASE.blocked) {
    return null;
  }

  return state.contracts.block.code === CONTRACTS_READ_FAILURE.newerVersion ? 'warning' : 'danger';
}

/**
 * The inspector follows the selection and what it shows about it, not every edit of the sheet. The
 * handlers it gets must stay the same between draws of the screen, or the memo here would be for nothing.
 */
export const InspectorPane = memo(function InspectorPane({ store, ...props }: InspectorPaneProps) {
  const { schema, selection, entry } = useInspectorView(store);
  const blocked = useSyncExternalStore(store.subscribe, () => blockedOf(store.getState()));

  return (
    <Inspector
      schema={schema}
      selection={selection}
      entry={entry}
      contractsBlocked={blocked}
      {...props}
    />
  );
});
