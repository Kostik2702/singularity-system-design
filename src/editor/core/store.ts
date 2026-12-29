import { applyPatches, enablePatches, produce, produceWithPatches, type Patch } from 'immer';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { SchemaFile } from '../../model';
import {
  contractCount,
  dropOrphans,
  emptyContractsFile,
  syncContractCounts,
  type ContractsFile,
} from '../../model/contracts/light';
import { ModelError } from '../../model/ops';
import {
  applyCommand,
  applyContractCommand,
  applyContractReversal,
  applyLinkedSchema,
  isContractCommand,
  isLinkedCommand,
  mergePolicy,
} from './commands';
import type { ContractCommand } from '../../common/types/editor/contract-commands';
import type {
  DispatchOptions,
  EditorCommand,
  LinkedCommand,
} from '../../common/types/editor/editor-command';
import type { EditorSelection } from '../../common/types/editor/editor-selection';
import type { SchemaCommand } from '../../common/types/editor/schema-commands';
import { createHistory, type DocPart, type HistoryScope, type PartPatches } from './history';
import { packPatches, unpackPatches } from './history-patches';

enablePatches();

/** Maximum number of undoable history entries; the oldest is dropped first. */
export const HISTORY_LIMIT = 200;
/**
 * Edits of the same field no more than this (ms) apart share one history entry. Does not apply to the
 * events of one drag gesture (`DispatchOptions.gesture`), which merge whatever the pause.
 */
export const MERGE_WINDOW_MS = 1000;

export type DispatchResult = { ok: true } | { ok: false; error: ModelError };

/** What is wrong with a damaged contracts file: invalid JSON (line) or a wrong shape (place; empty for the root). */
export type CorruptReason = { kind: 'json'; line: number } | { kind: 'shape'; at: string };

/** Why the contracts document could not be used; `io` also carries `schema_not_found` and `unsafe_path` in `detail`. */
export type ContractsBlock =
  | { code: 'newer_version' | 'io'; path: string; detail?: string }
  /** `reason` is absent when the format error gives nothing the panel could name. */
  | { code: 'corrupt'; path: string; reason?: CorruptReason }
  | { code: 'foreign'; path: string; ownerId: string }
  | { code: 'missing'; path: string; expected: number }
  /**
   * The path of the contracts file is taken by the file of another schema. With `clash` the path is the contracts file
   * of that schema (two entries, one file): `ownerFile` is then always set - the schema file of the owner.
   */
  | { code: 'conflict'; path: string; ownerId: string; clash?: 'contracts'; ownerFile?: string };

/** The contracts document is in memory only in `ready`; the other phases hold none. */
export type ContractsPhase =
  | { kind: 'unloaded' }
  | { kind: 'loading' }
  | { kind: 'ready'; doc: ContractsFile }
  | { kind: 'blocked'; block: ContractsBlock };

/** The edges whose records the patches of the contracts document touch: its paths are `['edges', edgeId, …]`. */
function editedEdges(patches: readonly Patch[]): string[] {
  const edges = new Set<string>();

  for (const { path } of patches) {
    const [root, edgeId] = path;

    if (root === 'edges' && typeof edgeId === 'string') {
      edges.add(edgeId);
    }
  }

  return [...edges];
}

/**
 * The scope of a step: the edges of the contracts patches for a contract command, the schema otherwise. A linked
 * command is a reversal when it changed the contracts too, and a step of the schema alone when the edge has no
 * records in the document (the edge it names is the only one a reversal touches).
 */
export function scopeOf(command: EditorCommand, contractsRedo: readonly Patch[]): HistoryScope {
  if (isContractCommand(command)) {
    return { kind: 'contracts', edges: editedEdges(contractsRedo) };
  }

  if (isLinkedCommand(command) && contractsRedo.length > 0) {
    return { kind: 'reversal', edges: [command.id] };
  }

  return { kind: 'schema' };
}

/**
 * FR-84: the step may be undone in the contracts view of these edges (any one of them for a chain). A reversal
 * never is, for any edge: it is undone in the schema view only (Q3).
 */
export function scopeIn(scope: HistoryScope | null, edgeIds: readonly string[]): boolean {
  return (
    scope !== null && scope.kind === 'contracts' && scope.edges.some((id) => edgeIds.includes(id))
  );
}

export interface EditorState {
  /** Immutable: every change produces a new object, unchanged parts keep their references. */
  schema: SchemaFile;
  selection: EditorSelection;
  /** The contracts document and its load phase; the schema commands never change it. */
  contracts: ContractsPhase;
  canUndo: boolean;
  canRedo: boolean;
  /** `schemaDirty || contractsDirty`. */
  isDirty: boolean;
  schemaDirty: boolean;
  contractsDirty: boolean;
  /**
   * A reversal step lies between the saved and the current state of the schema or of the contracts: the writer
   * writes the contracts first and the schema only after that succeeds (С-23). Read from the history positions,
   * so it does not outlive the save and an undo back to the saved state clears it.
   */
  linkedUnsaved: boolean;
  /** The saved state of the contracts is after a reversal step and that of the schema before it (С-27). */
  linkedHalfSaved: boolean;
  /** What the last step of the history touches (what `undo` would undo); null when there is none. */
  undoScope: HistoryScope | null;
  redoScope: HistoryScope | null;
  /**
   * The current history stamp of the part: a change takes a new one, an undo returns the earlier one. The
   * edits outside the history (the index reconciliation, the orphans) do not change it (К-08).
   */
  schemaRev: number;
  contractsRev: number;
  /** Grows by one on every `replaceSchema` and only there: unequal reads mean the schema was replaced between them. */
  schemaEpoch: number;
  dispatch: (command: EditorCommand, options?: DispatchOptions) => DispatchResult;
  undo: () => void;
  redo: () => void;
  /** The ids of the edges the schema has had in this session: a live set that only grows (3.2.7). */
  knownEdges: () => ReadonlySet<string>;
  /** Ids absent from the schema are dropped. */
  select: (selection: EditorSelection) => void;
  /** unloaded | blocked → loading; returns the token of this load. In another phase nothing changes (the current token). */
  beginContractsLoad: () => number;
  /** loading → unloaded and the token grows, so the late result of this load is skipped; in another phase nothing (С-22). */
  cancelContractsLoad: () => void;
  /**
   * loading → ready: the records of the edges the session has never had are dropped, the index of the schema
   * is reconciled with the document — both outside the history and without "unsaved". `absent` while the index
   * promises contracts → blocked `missing` (С-07; `path` is the contracts file path the session passes in). A token
   * that is not the current one, or a phase other than loading, is a late result and changes nothing.
   */
  settleContractsLoad: (
    token: number,
    result:
      | { kind: 'doc'; doc: ContractsFile }
      | { kind: 'absent'; path: string }
      | { kind: 'blocked'; block: ContractsBlock },
  ) => void;
  /**
   * ready → unloaded when no history step touches the contracts and the part is saved; the index is reconciled
   * once more. false = the document is held. In the phases without a document there is nothing to hold: true.
   * Call it only after `persistence.contractsSettled()`: the store does not see a write that has not finished, so
   * `true` is possible while the disk still holds a state that was undone since.
   */
  releaseContracts: () => boolean;
  /** The part of the document that was written; without `part` — the schema (the callers that know no contracts). */
  markSaved: (part?: DocPart) => void;
  /** The reversal steps applied now: the writer takes it before a write and gives it back to `markLinkedWritten`. */
  linkedMark: () => ReadonlySet<number>;
  /**
   * The disk of the part holds the reversal steps of `mark` while the part is not marked saved (the part changed during
   * the write, or only the stamp of `project.json` failed after the file was written): moves `linkedUnsaved` and
   * `linkedHalfSaved` to what the disk holds (С-27); the dirty flags do not move. With `recordFailed` (the file is on
   * disk, only its record failed) the part is held dirty by the `unrecorded` flag until `markSaved`, whatever an undo
   * does to the position.
   */
  markLinkedWritten: (part: DocPart, mark: ReadonlySet<number>, recordFailed?: boolean) => void;
  /**
   * Replaces the schema and resets history, selection and the dirty flags; the contracts document goes with
   * the old schema: the phase becomes `unloaded` and a late result of a load is skipped.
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

export function createEditorStore(
  schema: SchemaFile,
  options: EditorStoreOptions = {},
): EditorStore {
  const now = options.now ?? Date.now;
  const history = createHistory({ limit: HISTORY_LIMIT, mergeWindow: MERGE_WINDOW_MS });

  // The ids of the edges the schema has had in this session (3.2.7): only grows, so an undo that brings
  // an edge back finds its record in the contracts and an orphan of an older session never does. It is
  // topped up only when the array of edges is a new one: dragging a node does not make one.
  const knownEdgeIds = new Set<string>();
  let seenEdges: SchemaFile['edges'] | null = null;
  const learnEdges = (next: SchemaFile) => {
    if (next.edges === seenEdges) {
      return;
    }

    seenEdges = next.edges;

    for (const edge of next.edges) {
      knownEdgeIds.add(edge.id);
    }
  };

  learnEdges(schema);

  // Identifies the load whose result may still be taken: the begin makes a new one, the cancel and the
  // replacement of the schema retire it.
  let loadToken = 0;

  /** The index of the schema equal to the document, outside the history: the same object when it already is. */
  const reconciled = (base: SchemaFile, doc: ContractsFile): SchemaFile =>
    produce(base, (draft) => syncContractCounts(draft, doc));

  /**
   * After an undo or redo while the document is held: the index of the edges the step returned or changed equals
   * the document (С-18), outside the history. The schema of the step carries the index of its time, the document
   * is what holds the truth.
   */
  const reconciledReturned = (
    before: SchemaFile,
    after: SchemaFile,
    doc: ContractsFile,
  ): SchemaFile => {
    const had = new Set<object>(before.edges);
    const returned = after.edges.filter((edge) => !had.has(edge)).map((edge) => edge.id);

    return returned.length === 0
      ? after
      : produce(after, (draft) => syncContractCounts(draft, doc, returned));
  };

  /** Everything derived from the history position. */
  const positions = () => ({
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    isDirty: history.isDirty,
    schemaDirty: history.isDirtyPart('schema'),
    contractsDirty: history.isDirtyPart('contracts'),
    linkedUnsaved: history.linkedSince('schema') || history.linkedSince('contracts'),
    linkedHalfSaved: history.linkedHalfSaved(),
    undoScope: history.peekUndo(),
    redoScope: history.peekRedo(),
    schemaRev: history.rev('schema'),
    contractsRev: history.rev('contracts'),
  });

  /** The state with no selection and no history; the schema and the epoch are added by the caller. */
  const idleState = () => ({
    selection: { nodes: [], edges: [] } as EditorSelection,
    ...positions(),
  });

  return createStore<EditorState>()((set, get) => {
    /** Writes the documents that changed and everything derived from the history position in one `set`. */
    const publish = (next: { schema?: SchemaFile; contracts?: ContractsPhase }) => {
      if (next.schema !== undefined) {
        learnEdges(next.schema);
      }

      set((state) => {
        const nextSchema = next.schema ?? state.schema;

        return {
          schema: nextSchema,
          contracts: next.contracts ?? state.contracts,
          selection:
            next.schema === undefined
              ? state.selection
              : pruneSelection(state.selection, nextSchema),
          ...positions(),
        };
      });
    };

    const dispatchSchema = (
      command: SchemaCommand,
      options: DispatchOptions | undefined,
    ): DispatchResult => {
      const base = get().schema;
      let next: SchemaFile;
      let redoPatches: Patch[];
      let undoPatches: Patch[];

      try {
        [next, redoPatches, undoPatches] = produceWithPatches(base, (draft) =>
          applyCommand(draft, command),
        );
      } catch (error) {
        if (error instanceof ModelError) {
          return { ok: false, error };
        }

        throw error;
      }

      if (redoPatches.length === 0) {
        return { ok: true };
      }

      history.record(
        { schema: { undo: packPatches(undoPatches), redo: packPatches(redoPatches) } },
        mergePolicy(command, options),
        now(),
        scopeOf(command, []),
      );
      publish({ schema: next });

      return { ok: true };
    };

    const dispatchContract = (
      command: ContractCommand,
      options: DispatchOptions | undefined,
    ): DispatchResult => {
      const { schema: baseSchema, contracts: phase } = get();

      if (phase.kind !== 'ready') {
        return {
          ok: false,
          error: new ModelError('contracts_unavailable', 'The contracts are not loaded'),
        };
      }

      let nextDoc: ContractsFile;
      let redoDoc: Patch[];
      let undoDoc: Patch[];

      try {
        [nextDoc, redoDoc, undoDoc] = produceWithPatches(phase.doc, (draft) =>
          applyContractCommand(draft, baseSchema, command),
        );
      } catch (error) {
        if (error instanceof ModelError) {
          return { ok: false, error };
        }

        throw error;
      }

      if (redoDoc.length === 0) {
        return { ok: true };
      }

      const scope = scopeOf(command, redoDoc);
      // the index of the edges of the step follows the list in the document, in the same step
      const [nextSchema, redoSchema, undoSchema] = produceWithPatches(baseSchema, (draft) =>
        syncContractCounts(draft, nextDoc, editedEdges(redoDoc)),
      );
      const parts: PartPatches = { contracts: { undo: undoDoc, redo: redoDoc } };

      if (redoSchema.length > 0) {
        parts.schema = { undo: packPatches(undoSchema), redo: packPatches(redoSchema) };
      }

      history.record(parts, mergePolicy(command, options), now(), scope);
      publish({
        ...(redoSchema.length > 0 ? { schema: nextSchema } : {}),
        contracts: { kind: 'ready', doc: nextDoc },
      });

      return { ok: true };
    };

    /**
     * A step of both documents: the schema first, then the contracts over the new schema, both computed before
     * either is published, so a refusal of either leaves everything as it was. The index is not read: the
     * contracts that are not `ready` are refused whatever the edge's `contractCount` says (Q5). An edge with
     * no records in the document is a step of the schema alone.
     */
    const dispatchLinked = (command: LinkedCommand): DispatchResult => {
      const { schema: baseSchema, contracts: phase } = get();

      if (phase.kind !== 'ready') {
        return {
          ok: false,
          error: new ModelError('contracts_unavailable', 'The contracts are not loaded'),
        };
      }

      let nextSchema: SchemaFile;
      let redoSchema: Patch[];
      let undoSchema: Patch[];
      let nextDoc: ContractsFile;
      let redoDoc: Patch[];
      let undoDoc: Patch[];

      try {
        [nextSchema, redoSchema, undoSchema] = produceWithPatches(baseSchema, (draft) =>
          applyLinkedSchema(draft, command),
        );
        [nextDoc, redoDoc, undoDoc] = produceWithPatches(phase.doc, (draft) =>
          applyContractReversal(draft, nextSchema, command),
        );
      } catch (error) {
        if (error instanceof ModelError) {
          return { ok: false, error };
        }

        throw error;
      }

      const parts: PartPatches = {};

      if (redoSchema.length > 0) {
        parts.schema = { undo: packPatches(undoSchema), redo: packPatches(redoSchema) };
      }

      if (redoDoc.length > 0) {
        parts.contracts = { undo: undoDoc, redo: redoDoc };
      }

      if (parts.schema === undefined && parts.contracts === undefined) {
        return { ok: true };
      }

      history.record(parts, null, now(), scopeOf(command, redoDoc));
      publish({
        ...(parts.schema === undefined ? {} : { schema: nextSchema }),
        ...(parts.contracts === undefined ? {} : { contracts: { kind: 'ready', doc: nextDoc } }),
      });

      return { ok: true };
    };

    /** Applies one side (`undo` or `redo`) of a history entry to the parts it touches. */
    const walk = (entry: PartPatches | null, side: 'undo' | 'redo') => {
      if (entry === null) {
        return;
      }

      const { schema: baseSchema, contracts: phase } = get();
      const next: { schema?: SchemaFile; contracts?: ContractsPhase } = {};

      if (entry.schema !== undefined) {
        next.schema = applyPatches(baseSchema, unpackPatches(entry.schema[side]));
      }

      // A step of the contracts exists only while the document is held: `releaseContracts` refuses then.
      // The history has moved already, so a step that cannot be applied must not pass unnoticed.
      if (entry.contracts !== undefined) {
        if (phase.kind !== 'ready') {
          throw new Error(
            `A history step of the contracts cannot be applied: the contracts are ${phase.kind}`,
          );
        }

        next.contracts = {
          kind: 'ready',
          doc: applyPatches(phase.doc, unpackPatches(entry.contracts[side])),
        };
      }

      const held = next.contracts ?? phase;

      if (next.schema !== undefined && held.kind === 'ready') {
        next.schema = reconciledReturned(baseSchema, next.schema, held.doc);
      }

      publish(next);
    };

    return {
      schema,
      contracts: { kind: 'unloaded' },
      ...idleState(),
      schemaEpoch: 0,

      dispatch: (command, options) => {
        if (isContractCommand(command)) {
          return dispatchContract(command, options);
        }

        if (isLinkedCommand(command)) {
          return dispatchLinked(command);
        }

        return dispatchSchema(command, options);
      },

      undo: () => walk(history.undo(), 'undo'),

      redo: () => walk(history.redo(), 'redo'),

      select: (selection) => {
        const state = get();
        const next = pruneSelection(
          { nodes: [...selection.nodes], edges: [...selection.edges] },
          state.schema,
        );

        if (
          sameIds(next.nodes, state.selection.nodes) &&
          sameIds(next.edges, state.selection.edges)
        ) {
          return;
        }

        set({ selection: next });
      },

      beginContractsLoad: () => {
        const { contracts: phase } = get();

        if (phase.kind !== 'unloaded' && phase.kind !== 'blocked') {
          return loadToken;
        }

        loadToken += 1;
        set({ contracts: { kind: 'loading' } });

        return loadToken;
      },

      cancelContractsLoad: () => {
        if (get().contracts.kind !== 'loading') {
          return;
        }

        loadToken += 1;
        set({ contracts: { kind: 'unloaded' } });
      },

      settleContractsLoad: (token, result) => {
        const state = get();

        if (state.contracts.kind !== 'loading' || token !== loadToken) {
          return;
        }

        if (result.kind === 'blocked') {
          set({ contracts: { kind: 'blocked', block: result.block } });

          return;
        }

        if (result.kind === 'absent') {
          const expected = state.schema.edges.reduce((sum, edge) => sum + contractCount(edge), 0);

          if (expected > 0) {
            set({
              contracts: {
                kind: 'blocked',
                block: { code: 'missing', path: result.path, expected },
              },
            });

            return;
          }
        }

        const doc =
          result.kind === 'doc'
            ? dropOrphans(result.doc, knownEdgeIds)
            : emptyContractsFile(state.schema.id);

        set({ contracts: { kind: 'ready', doc }, schema: reconciled(state.schema, doc) });
      },

      releaseContracts: () => {
        const { schema: current, contracts: phase } = get();

        if (phase.kind !== 'ready') {
          return true;
        }

        if (history.steps('contracts') > 0 || history.isDirtyPart('contracts')) {
          return false;
        }

        set({ contracts: { kind: 'unloaded' }, schema: reconciled(current, phase.doc) });

        return true;
      },

      markSaved: (part = 'schema') => {
        history.markSaved(part);
        const { isDirty, schemaDirty, contractsDirty, linkedUnsaved, linkedHalfSaved } =
          positions();

        set({ isDirty, schemaDirty, contractsDirty, linkedUnsaved, linkedHalfSaved });
      },

      linkedMark: () => history.linkedMark(),

      knownEdges: () => knownEdgeIds,

      markLinkedWritten: (part, mark, recordFailed) => {
        history.markLinkedWritten(part, mark, recordFailed);
        const { isDirty, schemaDirty, contractsDirty, linkedUnsaved, linkedHalfSaved } =
          positions();

        set({ isDirty, schemaDirty, contractsDirty, linkedUnsaved, linkedHalfSaved });
      },

      replaceSchema: (nextSchema) => {
        history.reset();
        knownEdgeIds.clear();
        seenEdges = null;
        learnEdges(nextSchema);
        loadToken += 1;
        set((state) => ({
          schema: nextSchema,
          contracts: state.contracts.kind === 'unloaded' ? state.contracts : { kind: 'unloaded' },
          ...idleState(),
          schemaEpoch: state.schemaEpoch + 1,
        }));
      },
    };
  });
}
