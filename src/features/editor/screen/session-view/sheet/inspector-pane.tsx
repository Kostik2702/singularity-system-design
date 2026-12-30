import { memo, useSyncExternalStore } from 'react';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { CONTRACTS_READ_FAILURE } from '@/common/constants/editor/contracts-read-failure';
import type { EditorState } from '@/common/types/editor/store';
import type { ContractsEntryBlocked } from '@/common/types/features/editor/inspector/contracts-entry';
import type { InspectorPaneProps } from '@/common/types/features/editor/screen/session-view';
import { Inspector, useInspectorView } from '@/features/editor/inspector';

/**
 * "!" is red, amber for a file of a newer version; the number is back once the phase is not
 * `blocked`.
 */
function blockedOf(state: EditorState): ContractsEntryBlocked {
  if (state.contracts.kind !== CONTRACTS_PHASE.blocked) {
    return null;
  }

  return state.contracts.block.code === CONTRACTS_READ_FAILURE.newerVersion ? 'warning' : 'danger';
}

/**
 * The handlers it gets must stay the same between draws of the screen, or this memo is for nothing.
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
