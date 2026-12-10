import { applyPatches, enablePatches, produceWithPatches, type Patch } from 'immer';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { SchemaFile } from '../../model';
import { ModelError } from '../../model/ops';
import {
  applyCommand,
  mergePolicy,
  type DispatchOptions,
  type EditorCommand,
  type EditorSelection,
} from './commands';
import { createHistory } from './history';
import { packPatches, unpackPatches } from './history-patches';

enablePatches();

/** Maximum number of undoable history entries; the oldest is dropped first. */
export const HISTORY_LIMIT = 200;
/**
 * Edits of the same field closer than this (ms) share one history entry. Does not apply to the
 * events of one drag gesture (`DispatchOptions.gesture`), which merge whatever the pause.
 */
export const MERGE_WINDOW_MS = 1000;

export type { EditorSelection };

export type DispatchResult = { ok: true } | { ok: false; error: ModelError };

export interface EditorState {
  /** Immutable: every change produces a new object, unchanged parts keep their references. */
  schema: SchemaFile;
  selection: EditorSelection;
  canUndo: boolean;
  canRedo: boolean;
  isDirty: boolean;
  /** Grows by one on every `replaceSchema` and only there: unequal reads mean the schema was replaced between them. */
  schemaEpoch: number;
  dispatch: (command: EditorCommand, options?: DispatchOptions) => DispatchResult;
  undo: () => void;
  redo: () => void;
  /** Ids absent from the schema are dropped. */
  select: (selection: EditorSelection) => void;
  markSaved: () => void;
  /**
   * Replaces the schema and resets history, selection and the dirty flag.
   * Contract: the schema was JUST READ FROM DISK, so the disk is considered equal to it. Persistence
   * relies on that: when `schemaEpoch` grows it forgets "the disk is stale" and does not write the
   * loaded schema back over the disk, even when the very same object is passed again.
   */
  replaceSchema: (schema: SchemaFile) => void;
}

export type EditorStore = StoreApi<EditorState>;

export interface EditorStoreOptions {
  /** Clock for edit merging, ms. Defaults to `Date.now`. */
  now?: () => number;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/** Drops duplicates and ids missing from the schema. Returns `selection` itself when nothing changed. */
function pruneSelection(selection: EditorSelection, schema: SchemaFile): EditorSelection {
  const nodeIds = new Set(schema.nodes.map((n) => n.id));
  const edgeIds = new Set(schema.edges.map((e) => e.id));
  const nodes = [...new Set(selection.nodes)].filter((id) => nodeIds.has(id));
  const edges = [...new Set(selection.edges)].filter((id) => edgeIds.has(id));
  return sameIds(nodes, selection.nodes) && sameIds(edges, selection.edges)
    ? selection
    : { nodes, edges };
}

/** The state with no selection and no history; the schema and the epoch are added by the caller. */
const idleState = () => ({
  selection: { nodes: [], edges: [] } as EditorSelection,
  canUndo: false,
  canRedo: false,
  isDirty: false,
});

export function createEditorStore(
  schema: SchemaFile,
  options: EditorStoreOptions = {},
): EditorStore {
  const now = options.now ?? Date.now;
  const history = createHistory({ limit: HISTORY_LIMIT, mergeWindow: MERGE_WINDOW_MS });

  return createStore<EditorState>()((set, get) => {
    /** Writes the schema and everything derived from the history position in one `set`. */
    const publish = (nextSchema: SchemaFile) =>
      set((state) => ({
        schema: nextSchema,
        selection: pruneSelection(state.selection, nextSchema),
        canUndo: history.canUndo,
        canRedo: history.canRedo,
        isDirty: history.isDirty,
      }));

    return {
      schema,
      ...idleState(),
      schemaEpoch: 0,

      dispatch: (command, options) => {
        const base = get().schema;
        let next: SchemaFile;
        let redoPatches: Patch[];
        let undoPatches: Patch[];
        try {
          [next, redoPatches, undoPatches] = produceWithPatches(base, (draft) =>
            applyCommand(draft, command),
          );
        } catch (error) {
          if (error instanceof ModelError) return { ok: false, error };
          throw error;
        }
        if (redoPatches.length === 0) return { ok: true };
        history.record(
          { undo: packPatches(undoPatches), redo: packPatches(redoPatches) },
          mergePolicy(command, options),
          now(),
        );
        publish(next);
        return { ok: true };
      },

      undo: () => {
        const patches = history.undo();
        if (patches === null) return;
        publish(applyPatches(get().schema, unpackPatches(patches)));
      },

      redo: () => {
        const patches = history.redo();
        if (patches === null) return;
        publish(applyPatches(get().schema, unpackPatches(patches)));
      },

      select: (selection) => {
        const state = get();
        const next = pruneSelection(
          { nodes: [...selection.nodes], edges: [...selection.edges] },
          state.schema,
        );
        if (
          sameIds(next.nodes, state.selection.nodes) &&
          sameIds(next.edges, state.selection.edges)
        )
          return;
        set({ selection: next });
      },

      markSaved: () => {
        history.markSaved();
        set({ isDirty: history.isDirty });
      },

      replaceSchema: (nextSchema) => {
        history.reset();
        set((state) => ({
          schema: nextSchema,
          ...idleState(),
          schemaEpoch: state.schemaEpoch + 1,
        }));
      },
    };
  });
}
