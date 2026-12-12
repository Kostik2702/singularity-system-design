import { useCallback, useMemo, type RefObject } from 'react';
import { DuplicateEdgeError, duplicateOfEdge, type CanvasApi, type Point } from '../../../canvas';
import {
  createCommandRunner,
  deleteSelection,
  useEditor,
  type EditorSelection,
} from '../../../editor';
import type { EdgePatch, ModelError, NodePatch } from '../../../model/ops';
import { addNodeCommand } from './add-node';
import type { EditorSession, Session } from './use-editor-session';

export interface SessionCommandsInput {
  session: Session;
  /** A switch of the sheet is under way: no history moves meanwhile. */
  busy: boolean;
  report: EditorSession['report'];
  canvas: Pick<CanvasApi, 'screenToSheet'>;
  /** The element whose middle is where a new node goes. */
  sheetRef: RefObject<HTMLElement | null>;
  /** The corner of a node of a type centred on a point of the sheet, kept out from under the stamp. */
  cornerAt: (center: Point, typeKey: string) => Point;
}

/**
 * What the buttons, the palette, the inspector and the keys of the screen do to the open sheet.
 * Everything that goes to the inspector keeps its identity between draws, or its memo is for nothing.
 */
export function useSessionCommands({
  session,
  busy,
  report,
  canvas,
  sheetRef,
  cornerAt,
}: SessionCommandsInput) {
  const { store, persistence } = session;
  const dispatch = useEditor((state) => state.dispatch);

  const onCommandRejected = useCallback(
    (error: ModelError) =>
      report(
        error instanceof DuplicateEdgeError
          ? { kind: 'duplicateEdge', ...error.duplicate }
          : { kind: 'rejected', error },
      ),
    [report],
  );
  const send = useMemo(
    () => createCommandRunner(dispatch, onCommandRejected),
    [dispatch, onCommandRejected],
  );

  const save = () => void persistence.save();
  const undo = () => {
    if (!busy) store.getState().undo();
  };
  const redo = () => {
    if (!busy) store.getState().redo();
  };

  const addNode = (type: string) => {
    const rect = sheetRef.current?.getBoundingClientRect();
    const center = canvas.screenToSheet({
      x: (rect?.left ?? 0) + (rect?.width ?? 0) / 2,
      y: (rect?.top ?? 0) + (rect?.height ?? 0) / 2,
    });
    const command = addNodeCommand(store.getState().schema, center, type, cornerAt);
    if (command !== null && send(command) && command.type === 'addNode') {
      store.getState().select({ nodes: [command.args.id], edges: [] });
    }
  };

  const updateNode = useCallback(
    (id: string, patch: NodePatch) => void send({ type: 'updateNode', id, patch }),
    [send],
  );
  const updateEdge = useCallback(
    (id: string, patch: EdgePatch) => {
      // a change of type that makes the edge a copy of another is not refused: only said
      if (!send({ type: 'updateEdge', id, patch }) || patch.type === undefined) return;
      const twin = duplicateOfEdge(store.getState().schema, id);
      if (twin !== null) report({ kind: 'duplicateEdgeRetyped', ...twin });
    },
    [send, store, report],
  );
  const resetBends = useCallback(
    (id: string) => void send({ type: 'setEdgeWaypoints', id, waypoints: [] }),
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

  return {
    onCommandRejected,
    save,
    undo,
    redo,
    addNode,
    updateNode,
    updateEdge,
    resetBends,
    deleteTarget,
    selectTarget,
  };
}
