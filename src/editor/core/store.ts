import { applyPatches, enablePatches, produceWithPatches, type Patch } from 'immer';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { SchemaFile } from '../../model';
import { ModelError } from '../../model/ops';
import {
  applyCommand,
  isGestureCommand,
  mergeKey,
  type DispatchOptions,
  type EditorCommand,
} from './commands';
import { packPatches, unpackPatches, type HistoryPatch } from './history-patches';

enablePatches();

/** Maximum number of undoable history entries; the oldest is dropped first. */
export const HISTORY_LIMIT = 200;
/**
 * Edits of the same field closer than this (ms) share one history entry. Does not apply to the
 * events of one drag gesture (`DispatchOptions.gesture`), which merge whatever the pause.
 */
export const MERGE_WINDOW_MS = 1000;

export interface EditorSelection {
  nodes: string[];
  edges: string[];
}

export type DispatchResult = { ok: true } | { ok: false; error: ModelError };

export interface EditorState {
  /** Immutable: every change produces a new object, unchanged parts keep their references. */
  schema: SchemaFile;
  selection: EditorSelection;
  canUndo: boolean;
  canRedo: boolean;
  isDirty: boolean;
  dispatch: (command: EditorCommand, options?: DispatchOptions) => DispatchResult;
  undo: () => void;
  redo: () => void;
  /** Ids absent from the schema are dropped. */
  select: (selection: EditorSelection) => void;
  markSaved: () => void;
  /** Replaces the schema and resets history, selection and the dirty flag. */
  replaceSchema: (schema: SchemaFile) => void;
}

export type EditorStore = StoreApi<EditorState>;

export interface EditorStoreOptions {
  /** Clock for edit merging, ms. Defaults to `Date.now`. */
  now?: () => number;
}

/**
 * A history entry moves the document between two states. Every state of the document has a unique
 * stamp (a counter, never reused), so "is the current state the saved one" is a stamp comparison.
 */
interface HistoryEntry {
  undo: HistoryPatch[];
  redo: HistoryPatch[];
  before: number;
  after: number;
  mergeKey: string | null;
  /** A drag gesture's entry: it stays open across `markSaved` and ignores the merge window. */
  gesture: boolean;
  time: number;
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

export function createEditorStore(
  schema: SchemaFile,
  options: EditorStoreOptions = {},
): EditorStore {
  const now = options.now ?? Date.now;

  let undoStack: HistoryEntry[] = [];
  let redoStack: HistoryEntry[] = [];
  let stampCounter = 0;
  let current = 0;
  // Stamps are never reused, so a saved state that was evicted by the limit or cut off by a new
  // command can never equal `current` again: isDirty stays true until the next markSaved.
  let saved = 0;
  // the entry the next command may merge into; cleared by undo (and so redo needs no reset) and markSaved
  // (markSaved keeps a drag gesture's entry: an autosave in the middle of a drag must not split it)
  let mergeTarget: HistoryEntry | null = null;

  const nextStamp = () => ++stampCounter;

  return createStore<EditorState>()((set, get) => {
    /** Writes the schema and everything derived from the history position in one `set`. */
    const publish = (nextSchema: SchemaFile) =>
      set((state) => ({
        schema: nextSchema,
        selection: pruneSelection(state.selection, nextSchema),
        canUndo: undoStack.length > 0,
        canRedo: redoStack.length > 0,
        isDirty: current !== saved,
      }));

    return {
      schema,
      selection: { nodes: [], edges: [] },
      canUndo: false,
      canRedo: false,
      isDirty: false,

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
        const redo = packPatches(redoPatches);
        const undo = packPatches(undoPatches);

        const time = now();
        const key = mergeKey(command, options);
        const gesture = isGestureCommand(command, options);
        const target = mergeTarget;
        const after = nextStamp();

        if (
          target !== null &&
          key !== null &&
          target.mergeKey === key &&
          (gesture || time - target.time <= MERGE_WINDOW_MS)
        ) {
          // the inverse of the later change runs first
          target.undo = [...undo, ...target.undo];
          target.redo = [...target.redo, ...redo];
          target.after = after;
          target.time = time;
        } else {
          // a new command cuts off the redo branch
          redoStack = [];
          const entry: HistoryEntry = {
            undo,
            redo,
            before: current,
            after,
            mergeKey: key,
            gesture,
            time,
          };
          undoStack.push(entry);
          if (undoStack.length > HISTORY_LIMIT) {
            undoStack.shift();
          }
          mergeTarget = entry;
        }
        current = after;
        publish(next);
        return { ok: true };
      },

      undo: () => {
        const entry = undoStack.pop();
        if (entry === undefined) return;
        redoStack.push(entry);
        current = entry.before;
        mergeTarget = null;
        publish(applyPatches(get().schema, unpackPatches(entry.undo)));
      },

      redo: () => {
        const entry = redoStack.pop();
        if (entry === undefined) return;
        undoStack.push(entry);
        current = entry.after;
        publish(applyPatches(get().schema, unpackPatches(entry.redo)));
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
        saved = current;
        if (mergeTarget !== null && !mergeTarget.gesture) mergeTarget = null;
        set({ isDirty: false });
      },

      replaceSchema: (nextSchema) => {
        undoStack = [];
        redoStack = [];
        mergeTarget = null;
        current = nextStamp();
        saved = current;
        set({
          schema: nextSchema,
          selection: { nodes: [], edges: [] },
          canUndo: false,
          canRedo: false,
          isDirty: false,
        });
      },
    };
  });
}
