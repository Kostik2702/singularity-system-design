import { applyPatches, enablePatches, produce, produceWithPatches, type Patch } from 'immer';
import { createStore } from 'zustand/vanilla';
import type { HistoryScope, PartPatches } from '../../common/types/editor/history';
import type {
  EditorStoreOptions,
  EditorStore,
  EditorState,
  DispatchResult,
  ChangedDocuments,
} from '../../common/types/editor/store';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import type { ContractCommand } from '../../common/types/editor/contract-commands';
import type {
  DispatchOptions,
  EditorCommand,
  LinkedCommand,
} from '../../common/types/editor/editor-command';
import type { EditorSelection } from '../../common/types/editor/editor-selection';
import type { SchemaCommand } from '../../common/types/editor/schema-commands';
import { DOC_PART } from '../../common/constants/model/doc-part';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import { MODEL_OP_ERROR } from '../../common/constants/model/model-op-error';
import type { ValueOf } from '../../common/types/shared/value-of';
import { HISTORY_STEP } from '../../common/constants/editor/history-step';
import { CONTRACTS_LOAD_RESULT } from '../../common/constants/editor/contracts-load-result';
import { CONTRACTS_READ_FAILURE } from '../../common/constants/editor/contracts-read-failure';
import {
  contractCount,
  dropOrphans,
  emptyContractsFile,
  syncContractCounts,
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
import { createHistory } from './history';
import { packPatches, unpackPatches } from './history-patches';

enablePatches();

/** Maximum number of undoable history entries; the oldest is dropped first. */
export const HISTORY_LIMIT = 200;
/**
 * Edits of the same field no more than this (ms) apart share one history entry. Does not apply to the
 * events of one drag gesture (`DispatchOptions.gesture`), which merge whatever the pause.
 */
export const MERGE_WINDOW_MS = 1000;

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
    return { kind: DOC_PART.contracts, edges: editedEdges(contractsRedo) };
  }

  if (isLinkedCommand(command) && contractsRedo.length > 0) {
    return { kind: DOC_PART.reversal, edges: [command.id] };
  }

  return { kind: DOC_PART.schema };
}

/**
 * FR-84: the step may be undone in the contracts view of these edges (any one of them for a chain). A reversal
 * never is, for any edge: it is undone in the schema view only (Q3).
 */
export function scopeIn(scope: HistoryScope | null, edgeIds: readonly string[]): boolean {
  return (
    scope !== null &&
    scope.kind === DOC_PART.contracts &&
    scope.edges.some((id) => edgeIds.includes(id))
  );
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
    schemaDirty: history.isDirtyPart(DOC_PART.schema),
    contractsDirty: history.isDirtyPart(DOC_PART.contracts),
    linkedUnsaved: history.linkedSince(DOC_PART.schema) || history.linkedSince(DOC_PART.contracts),
    linkedHalfSaved: history.linkedHalfSaved(),
    undoScope: history.peekUndo(),
    redoScope: history.peekRedo(),
    schemaRev: history.rev(DOC_PART.schema),
    contractsRev: history.rev(DOC_PART.contracts),
  });

  /** The state with no selection and no history; the schema and the epoch are added by the caller. */
  const idleState = () => ({
    selection: { nodes: [], edges: [] } as EditorSelection,
    ...positions(),
  });

  return createStore<EditorState>()((set, get) => {
    /** Writes the documents that changed and everything derived from the history position in one `set`. */
    const publish = (next: ChangedDocuments) => {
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

      if (phase.kind !== CONTRACTS_PHASE.ready) {
        return {
          ok: false,
          error: new ModelError(
            MODEL_OP_ERROR.contractsUnavailable,
            'The contracts are not loaded',
          ),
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
        contracts: { kind: CONTRACTS_PHASE.ready, doc: nextDoc },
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

      if (phase.kind !== CONTRACTS_PHASE.ready) {
        return {
          ok: false,
          error: new ModelError(
            MODEL_OP_ERROR.contractsUnavailable,
            'The contracts are not loaded',
          ),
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
        ...(parts.contracts === undefined
          ? {}
          : { contracts: { kind: CONTRACTS_PHASE.ready, doc: nextDoc } }),
      });

      return { ok: true };
    };

    /** Applies one side (`undo` or `redo`) of a history entry to the parts it touches. */
    const walk = (entry: PartPatches | null, side: ValueOf<typeof HISTORY_STEP>) => {
      if (entry === null) {
        return;
      }

      const { schema: baseSchema, contracts: phase } = get();
      const next: ChangedDocuments = {};

      if (entry.schema !== undefined) {
        next.schema = applyPatches(baseSchema, unpackPatches(entry.schema[side]));
      }

      // A step of the contracts exists only while the document is held: `releaseContracts` refuses then.
      // The history has moved already, so a step that cannot be applied must not pass unnoticed.
      if (entry.contracts !== undefined) {
        if (phase.kind !== CONTRACTS_PHASE.ready) {
          throw new Error(
            `A history step of the contracts cannot be applied: the contracts are ${phase.kind}`,
          );
        }

        next.contracts = {
          kind: CONTRACTS_PHASE.ready,
          doc: applyPatches(phase.doc, unpackPatches(entry.contracts[side])),
        };
      }

      const held = next.contracts ?? phase;

      if (next.schema !== undefined && held.kind === CONTRACTS_PHASE.ready) {
        next.schema = reconciledReturned(baseSchema, next.schema, held.doc);
      }

      publish(next);
    };

    return {
      schema,
      contracts: { kind: CONTRACTS_PHASE.unloaded },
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

      undo: () => walk(history.undo(), HISTORY_STEP.undo),

      redo: () => walk(history.redo(), HISTORY_STEP.redo),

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

        if (phase.kind !== CONTRACTS_PHASE.unloaded && phase.kind !== CONTRACTS_PHASE.blocked) {
          return loadToken;
        }

        loadToken += 1;
        set({ contracts: { kind: CONTRACTS_PHASE.loading } });

        return loadToken;
      },

      cancelContractsLoad: () => {
        if (get().contracts.kind !== CONTRACTS_PHASE.loading) {
          return;
        }

        loadToken += 1;
        set({ contracts: { kind: CONTRACTS_PHASE.unloaded } });
      },

      settleContractsLoad: (token, result) => {
        const state = get();

        if (state.contracts.kind !== CONTRACTS_PHASE.loading || token !== loadToken) {
          return;
        }

        if (result.kind === CONTRACTS_LOAD_RESULT.blocked) {
          set({ contracts: { kind: CONTRACTS_PHASE.blocked, block: result.block } });

          return;
        }

        if (result.kind === CONTRACTS_LOAD_RESULT.absent) {
          const expected = state.schema.edges.reduce((sum, edge) => sum + contractCount(edge), 0);

          if (expected > 0) {
            set({
              contracts: {
                kind: CONTRACTS_PHASE.blocked,
                block: { code: CONTRACTS_READ_FAILURE.missing, path: result.path, expected },
              },
            });

            return;
          }
        }

        const doc =
          result.kind === CONTRACTS_LOAD_RESULT.doc
            ? dropOrphans(result.doc, knownEdgeIds)
            : emptyContractsFile(state.schema.id);

        set({
          contracts: { kind: CONTRACTS_PHASE.ready, doc },
          schema: reconciled(state.schema, doc),
        });
      },

      releaseContracts: () => {
        const { schema: current, contracts: phase } = get();

        if (phase.kind !== CONTRACTS_PHASE.ready) {
          return true;
        }

        if (history.steps(DOC_PART.contracts) > 0 || history.isDirtyPart(DOC_PART.contracts)) {
          return false;
        }

        set({
          contracts: { kind: CONTRACTS_PHASE.unloaded },
          schema: reconciled(current, phase.doc),
        });

        return true;
      },

      markSaved: (part = DOC_PART.schema) => {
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
          contracts:
            state.contracts.kind === CONTRACTS_PHASE.unloaded
              ? state.contracts
              : { kind: CONTRACTS_PHASE.unloaded },
          ...idleState(),
          schemaEpoch: state.schemaEpoch + 1,
        }));
      },
    };
  });
}
