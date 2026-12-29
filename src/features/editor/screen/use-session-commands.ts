import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { SCHEMA_COMMAND } from '../../../common/constants/editor/schema-command';
import { LINKED_COMMAND } from '../../../common/constants/editor/linked-command';
import {
  DuplicateEdgeError,
  duplicateOfEdge,
  type CanvasApi,
  type CornerAt,
  type Point,
} from '../../../canvas';
import {
  createCommandRunner,
  deleteSelection,
  useEditor,
  type ContractsPhase,
  type EditorState,
} from '../../../editor';
import type { EditorSelection } from '../../../common/types/editor/editor-selection';
import { ModelError, type EdgePatch, type NodePatch } from '../../../model/ops';
import { addNodeCommand } from './add-node';
import type { Notice } from './errors';
import type { ReversalEnd } from './project-session';
import type { EditorSession, Session } from './use-editor-session';

/**
 * The wait of a reversal for the contracts, one for the session: it lives above the views, so it outlasts the
 * sheet that started it. `isHeld` is the guard (current at the call); `pending` is what the screen draws.
 */
export interface ReversalGate {
  pending: boolean;
  isHeld(): boolean;
  hold(next: boolean): void;
}

export function useReversalGate(): ReversalGate {
  const held = useRef(false);
  const [pending, setPending] = useState(false);
  const isHeld = useCallback(() => held.current, []);
  const hold = useCallback((next: boolean) => {
    held.current = next;
    setPending(next);
  }, []);

  return { pending, isHeld, hold };
}

export interface SessionCommandsInput {
  session: Session;
  /** A switch of the sheet is under way: no history moves and no node is added meanwhile. */
  busy: boolean;
  report: EditorSession['report'];
  canvas: Pick<CanvasApi, 'screenToSheet'>;
  /** The element whose middle is where a new node goes. */
  sheetRef: RefObject<HTMLElement | null>;
  /** Measures the page and gives `cornerAt` for one added node (`useClearPlacement`). */
  measureCorner: () => CornerAt;
  /** The gate of the session; without one the hook keeps its own, which lasts only as long as the hook. */
  reversal?: ReversalGate;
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
  measureCorner,
  reversal,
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

  // The reversal waits for the contracts: the whole screen is busy with it, whichever edge is selected.
  // A result after the sheet is gone is not told.
  const ownGate = useReversalGate();
  const { pending: reversePending, isHeld, hold } = reversal ?? ownGate;
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  const save = () => void persistence.save();
  // A reversal that waits for the contracts keeps the history still, as a switch of the sheet does.
  // Whether the step was made, so that the caller does not announce one that was not.
  const undo = () => {
    if (busy || isHeld()) {
      return false;
    }

    store.getState().undo();

    return true;
  };

  const redo = () => {
    if (busy || isHeld()) {
      return false;
    }

    store.getState().redo();

    return true;
  };

  /** Adds a node centred on the point of the screen `at`; without it, in the middle of the visible part of the sheet. */
  const addNode = (type: string, at?: Point) => {
    // the palette is not under the `inert` of the sheet: nothing is added while the screen is busy
    if (busy) {
      return;
    }

    const rect = sheetRef.current?.getBoundingClientRect();
    const center = canvas.screenToSheet(
      at ?? {
        x: (rect?.left ?? 0) + (rect?.width ?? 0) / 2,
        y: (rect?.top ?? 0) + (rect?.height ?? 0) / 2,
      },
    );
    const topLeft = canvas.screenToSheet({ x: rect?.left ?? 0, y: rect?.top ?? 0 });
    const bottomRight = canvas.screenToSheet({ x: rect?.right ?? 0, y: rect?.bottom ?? 0 });
    // a given point is kept as it is: no rows of the view, as at a drop on the open sheet
    const view =
      rect === undefined || at !== undefined
        ? undefined
        : { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
    const command = addNodeCommand(store.getState().schema, center, type, measureCorner(), view);

    if (command !== null && send(command) && command.type === SCHEMA_COMMAND.addNode) {
      store.getState().select({ nodes: [command.args.id], edges: [] });
    }
  };

  const updateNode = useCallback(
    (id: string, patch: NodePatch) => void send({ type: SCHEMA_COMMAND.updateNode, id, patch }),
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
        report({ kind: 'duplicateEdgeRetyped', ...twin });
      }
    },
    [send, store, report],
  );
  /**
   * The reversal of an edge (FR-138). The store does not believe the index: whatever the edge says, a phase of the
   * contracts that is not `ready` is read first (3.5); except a file of a newer version, which is refused at once:
   * reading it again would give the same answer. Settled at once (undefined) when nothing is to be read, else
   * a promise for the time of the read.
   */
  const reverseEdge = useCallback(
    (id: string): Promise<void> | undefined => {
      if (isHeld()) {
        return undefined;
      }

      const step = (phase: ContractsPhase): ReversalEnd => {
        const refusal = reversalRefusal(store.getState().dispatch, phase, id);
        const twin = refusal === null ? duplicateOfEdge(store.getState().schema, id) : null;
        const notice: Notice | null =
          twin === null ? refusal : { kind: 'duplicateEdgeRetyped', ...twin };

        if (notice !== null) {
          report(notice);
        }

        // an edge that is gone was removed by the user: nothing to keep them here for
        const gone = refusal?.kind === 'rejected' && refusal.error.code === 'not_found';

        return { notice, refused: refusal !== null && !gone, untold: false };
      };

      const phase = store.getState().contracts;

      if (
        phase.kind === 'ready' ||
        (phase.kind === 'blocked' && phase.block.code === 'newer_version')
      ) {
        step(phase);

        return undefined;
      }

      hold(true);
      const lost: Notice = {
        kind: 'rejected',
        error: new ModelError('contracts_unavailable', 'The contracts are not loaded'),
      };
      const read = session.contracts
        .withContracts(step)
        .then((done): ReversalEnd => {
          if (done) {
            return done;
          }

          // no result: the chunk of the contracts did not come, or the session is gone and the notice would be a stranger's
          if (mounted.current) {
            report(lost);
          }

          return { notice: lost, refused: true, untold: !mounted.current };
        })
        .finally(() => hold(false));

      // a thrown read is a refusal that nothing has told
      session.trackReversal?.(read.catch(() => ({ notice: lost, refused: true, untold: true })));

      return read.then(() => undefined);
    },
    [store, session, report, isHeld, hold],
  );
  const resetBends = useCallback(
    (id: string) => void send({ type: SCHEMA_COMMAND.setEdgeWaypoints, id, waypoints: [] }),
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
    reversePending,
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

  const result = dispatch({ type: LINKED_COMMAND.reverseEdge, id });

  if (result.ok) {
    return null;
  }

  return result.error.code === 'unknown_form'
    ? { kind: 'reverseUnknownForm' }
    : { kind: 'rejected', error: result.error };
}
