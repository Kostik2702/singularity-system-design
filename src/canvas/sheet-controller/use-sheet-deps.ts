import { useCallback, useMemo } from 'react';
import type { CommandDeps } from '../../common/types/canvas/command-deps';
import type { SheetStore } from '../../common/types/canvas/sheet-controller';
import type { WaypointCommandSender } from '../../common/types/canvas/sheet-context';
import type { EditorSelection } from '../../common/types/editor/editor-selection';
import { createCommandRunner } from '../../editor';
import { ID_PREFIX, newId } from '../../model';
import type { ModelError } from '../../model/ops';
import { useLatest } from './use-latest';

/** What the handlers of the sheet's gestures are given; each keeps its identity while the schema changes. */
export function useSheetDeps(
  { schema, selection, dispatch, select }: SheetStore,
  onCommandRejected: (error: ModelError) => void,
) {
  // A click reports its node and edge changes in the same tick, before this component renders
  // again: the second report must see what the first one wrote, so the selection is kept here too.
  const selectionRef = useLatest(selection);
  const selectionDeps = useMemo(
    () => ({
      getSelection: () => selectionRef.current,
      select: (next: EditorSelection) => {
        selectionRef.current = next;
        select(next);
      },
    }),
    [select, selectionRef],
  );

  const schemaRef = useLatest(schema);
  const getSchema = useCallback(() => schemaRef.current, [schemaRef]);

  const deps = useMemo<CommandDeps>(
    () => ({ dispatch, onRejected: onCommandRejected }),
    [dispatch, onCommandRejected],
  );
  const connectDeps = useMemo(
    () => ({ ...deps, getSchema, newId: () => newId(ID_PREFIX.edge) }),
    [deps, getSchema],
  );

  const sendWaypoints = useMemo<WaypointCommandSender>(
    () => createCommandRunner(dispatch, onCommandRejected),
    [dispatch, onCommandRejected],
  );

  return { selectionDeps, getSchema, deps, connectDeps, sendWaypoints };
}
