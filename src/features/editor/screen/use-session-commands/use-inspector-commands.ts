import { useCallback } from 'react';
import { SCHEMA_COMMAND } from '../../../../common/constants/editor/schema-command';
import { NOTICE_KIND } from '../../../../common/constants/features/notice-kind';
import type { EditorSelection } from '../../../../common/types/editor/editor-selection';
import type { InspectorCommandsInput } from '../../../../common/types/features/editor/session-commands';
import type { EdgePatch, NodePatch } from '../../../../common/types/model/operation-args';
import { duplicateOfEdge } from '../../../../canvas';
import { deleteSelection } from '../../../../editor';

/** What the inspector does to the open sheet; each handler keeps its identity between draws. */
export function useInspectorCommands({ store, send, report }: InspectorCommandsInput) {
  const updateNode = useCallback(
    (id: string, patch: NodePatch) => {
      send({ type: SCHEMA_COMMAND.updateNode, id, patch });
    },
    [send],
  );
  const updateEdge = useCallback(
    (id: string, patch: EdgePatch) => {
      // a change of type that makes the edge a copy of another is not refused: only said
      if (!send({ type: SCHEMA_COMMAND.updateEdge, id, patch }) || patch.type === undefined) {
        return;
      }

      const twin = duplicateOfEdge(store.getState().schema, id);

      if (twin !== null) {
        report({ kind: NOTICE_KIND.duplicateEdgeRetyped, ...twin });
      }
    },
    [send, store, report],
  );
  const resetBends = useCallback(
    (id: string) => {
      send({ type: SCHEMA_COMMAND.setEdgeWaypoints, id, waypoints: [] });
    },
    [send],
  );
  const deleteTarget = useCallback(
    (target: EditorSelection) => deleteSelection(store.getState().schema, target, send),
    [store, send],
  );
  const selectTarget = useCallback(
    (next: EditorSelection) => store.getState().select(next),
    [store],
  );

  return { updateNode, updateEdge, resetBends, deleteTarget, selectTarget };
}
