import { useReactFlow, useReactFlowStoreApi } from '@xyflow/react';
import { useState, type RefObject } from 'react';
import type { Viewport } from '../../common/types/canvas/canvas-api';
import { useEditor } from '../../editor';
import { useTranslation } from '../../i18n';
import type { ModelError } from '../../model/ops';
import { useBeforeDelete } from './use-before-delete';
import { useChangeHandlers } from './use-change-handlers';
import { useDropHandlers } from './use-drop-handlers';
import { useHeldDrag } from './use-held-drag';
import { useSheetDeps } from './use-sheet-deps';
import { useSheetElements } from './use-sheet-elements';

/**
 * What the sheet draws and how it answers React Flow: the nodes and edges made from the editor's
 * state, the layer of names, and the handlers that turn gestures into editor commands. Every handler
 * keeps its identity while the schema changes (it reads the schema through `useLatest`): a new handler
 * makes React Flow take the whole sheet in again.
 */
export function useSheetController(
  onCommandRejected: (error: ModelError) => void,
  keepClearOf?: RefObject<Element | null>,
  initialViewport?: Viewport,
) {
  const { t } = useTranslation();
  const schema = useEditor((state) => state.schema);
  const selection = useEditor((state) => state.selection);
  const dispatch = useEditor((state) => state.dispatch);
  const select = useEditor((state) => state.select);
  const { screenToFlowPosition } = useReactFlow();
  const flow = useReactFlowStoreApi();
  // React Flow keeps `fitView` queued until the first node is measured, so on an empty sheet it
  // would fit the view around the first node dropped and move it away from the pointer. A sheet
  // is built per opened schema, so the choice is made once, when it opens. A given view is kept as it is.
  const [shouldFitOnOpen] = useState(
    () => schema.nodes.length > 0 && initialViewport === undefined,
  );
  const held = useHeldDrag();
  const drawn = { schema, selection, dragged: held.dragged };
  const { nodes, edges, labelLayer, resync } = useSheetElements(t, drawn);
  const store = { schema, selection, dispatch, select };
  const { selectionDeps, getSchema, deps, connectDeps, sendWaypoints } = useSheetDeps(
    store,
    onCommandRejected,
  );
  const wiring = { deps, selectionDeps, getSchema, connectDeps };
  const { draggedRef, updateDragged } = held;
  const changeHandlers = useChangeHandlers(wiring, { draggedRef, updateDragged, resync });
  const onBeforeDelete = useBeforeDelete(deps, getSchema, flow);
  const dropDeps = { deps, getSchema, selectionDeps, screenToFlowPosition };
  const dropHandlers = useDropHandlers(dropDeps, keepClearOf);

  return {
    fitOnOpen: shouldFitOnOpen,
    nodes,
    edges,
    labelLayer,
    sendWaypoints,
    ...changeHandlers,
    onBeforeDelete,
    ...dropHandlers,
  };
}
