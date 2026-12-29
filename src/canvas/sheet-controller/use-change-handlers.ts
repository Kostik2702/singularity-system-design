import type {
  IsValidConnection,
  OnConnect,
  OnConnectEnd,
  OnEdgesChange,
  OnNodesChange,
} from '@xyflow/react';
import { useCallback } from 'react';
import type { SchemaFlowNode } from '@/common/types/canvas/flow-nodes';
import type { ChangeWiring, DragWiring } from '@/common/types/canvas/sheet-controller';
import { canConnect, handleConnect, handleConnectionEnd } from '@/canvas/connect';
import { nodeIdAtRelease } from '@/canvas/connection-end';
import { handleNodeChanges } from '@/canvas/node-moves';
import { handleEdgeChanges } from '@/canvas/selection-changes';

/** How the sheet answers React Flow's changes of nodes and edges and its connection drags. */
export function useChangeHandlers(
  { deps, selectionDeps, getSchema, connectDeps }: ChangeWiring,
  { draggedRef, updateDragged, resync }: DragWiring,
) {
  const onNodesChange = useCallback<OnNodesChange<SchemaFlowNode>>(
    (changes) =>
      handleNodeChanges(changes.toArray(), {
        ...deps,
        ...selectionDeps,
        getSchema,
        getDragged: () => draggedRef.current,
        setDragged: updateDragged,
        resync,
      }),
    [deps, selectionDeps, getSchema, draggedRef, updateDragged, resync],
  );

  const onEdgesChange = useCallback<OnEdgesChange>(
    (changes) => handleEdgeChanges(changes.toArray(), selectionDeps),
    [selectionDeps],
  );

  const isValidConnection = useCallback<IsValidConnection>(
    (connection) => 'source' in connection && canConnect(getSchema(), connection),
    [getSchema],
  );

  const onConnect = useCallback<OnConnect>(
    (connection) => handleConnect(connection, connectDeps),
    [connectDeps],
  );

  // a drop on a point arrives in `onConnect`; only a drop on the body of a node is handled here, and
  // the node is the one under the point where the drag ended, not `event.target` (a touch's target is
  // where it began; a name of an edge may lie on the node)
  const onConnectEnd = useCallback<OnConnectEnd>(
    (event, state) =>
      handleConnectionEnd(
        {
          from: state.fromNode?.id ?? null,
          onHandle: state.toHandle !== null,
          over: nodeIdAtRelease(event),
        },
        connectDeps,
      ),
    [connectDeps],
  );

  return { onNodesChange, onEdgesChange, onConnect, onConnectEnd, isValidConnection };
}
