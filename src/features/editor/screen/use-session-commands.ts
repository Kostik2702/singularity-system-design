import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';
import { DuplicateEdgeError, duplicateOfEdge, type CanvasApi, type Point } from '../../../canvas';
import {
  createCommandRunner,
  deleteSelection,
  useEditor,
  type ContractsPhase,
  type EditorSelection,
  type EditorState,
} from '../../../editor';
import { ModelError, type EdgePatch, type NodePatch } from '../../../model/ops';
import { addNodeCommand } from './add-node';
import type { Notice } from './errors';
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
    const topLeft = canvas.screenToSheet({ x: rect?.left ?? 0, y: rect?.top ?? 0 });
    const bottomRight = canvas.screenToSheet({ x: rect?.right ?? 0, y: rect?.bottom ?? 0 });
    const view =
      rect === undefined
        ? undefined
        : { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
    const command = addNodeCommand(store.getState().schema, center, type, cornerAt, view);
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
  // A second click while the contracts are read changes nothing; a result after the sheet is gone is not told.
  const reversing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /**
   * The reversal of an edge (FR-138). The store does not believe the index: whatever the edge says, a phase of the
   * contracts that is not `ready` is read first (3.5). Settled at once (undefined) when the document is held, else
   * a promise for the time of the read.
   */
  const reverseEdge = useCallback(
    (id: string): Promise<void> | undefined => {
      if (reversing.current) return undefined;
      const step = (phase: ContractsPhase) => {
        const refusal = reversalRefusal(store.getState().dispatch, phase, id);
        if (refusal !== null) {
          report(refusal);
          return;
        }
        const twin = duplicateOfEdge(store.getState().schema, id);
        if (twin !== null) report({ kind: 'duplicateEdgeRetyped', ...twin });
      };
      const phase = store.getState().contracts;
      if (phase.kind === 'ready') {
        step(phase);
        return undefined;
      }
      reversing.current = true;
      return session.contracts
        .withContracts(step)
        .then((done) => {
          // no result: the chunk of the contracts did not come, or the session is gone and the notice would be a stranger's
          if (done === null && mounted.current) {
            report({
              kind: 'rejected',
              error: new ModelError('contracts_unavailable', 'The contracts are not loaded'),
            });
          }
        })
        .finally(() => {
          reversing.current = false;
        });
    },
    [store, session.contracts, report],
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
    reverseEdge,
    resetBends,
    deleteTarget,
    selectTarget,
  };
}

/** Why the reversal of the edge `id` did not happen, as a notice; null when it did. A refusal changes nothing. */
function reversalRefusal(
  dispatch: EditorState['dispatch'],
  phase: ContractsPhase,
  id: string,
): Notice | null {
  if (phase.kind === 'blocked') {
    return phase.block.code === 'newer_version'
      ? { kind: 'reverseNewerVersion' }
      : { kind: 'reverseBlocked', path: phase.block.path };
  }
  const result = dispatch({ type: 'reverseEdge', id });
  if (result.ok) return null;
  return result.error.code === 'unknown_form'
    ? { kind: 'reverseUnknownForm' }
    : { kind: 'rejected', error: result.error };
}
