import { produceWithPatches, type Patch } from 'immer';
import type { ContractCommand } from '../../common/types/editor/contract-commands';
import type {
  DispatchOptions,
  EditorCommand,
  LinkedCommand,
} from '../../common/types/editor/editor-command';
import type { ChangePatches, PartPatches } from '../../common/types/editor/history';
import type { SchemaCommand } from '../../common/types/editor/schema-commands';
import type {
  ChangedDocuments,
  DispatchRefused,
  DispatchResult,
} from '../../common/types/editor/store';
import type { EditorStoreContext } from '../../common/types/editor/store-context';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import { MODEL_OP_ERROR } from '../../common/constants/model/model-op-error';
import { syncContractCounts } from '../../model/contracts/light';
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
import { editedEdges, scopeOf } from './history-scope';
import { packPatches } from './history-patches';
import { publish } from './store-state';

export function dispatch(
  context: EditorStoreContext,
  command: EditorCommand,
  options: DispatchOptions | undefined,
): DispatchResult {
  if (isContractCommand(command)) {
    return dispatchContract(context, command, options);
  }

  if (isLinkedCommand(command)) {
    return dispatchLinked(context, command);
  }

  return dispatchSchema(context, command, options);
}

function dispatchSchema(
  context: EditorStoreContext,
  command: SchemaCommand,
  options: DispatchOptions | undefined,
): DispatchResult {
  const base = context.get().schema;
  let next: SchemaFile;
  let redoPatches: Patch[];
  let undoPatches: Patch[];

  try {
    [next, redoPatches, undoPatches] = produceWithPatches(base, (draft) =>
      applyCommand(draft, command),
    );
  } catch (error) {
    return refusalOf(error);
  }

  if (redoPatches.length === 0) {
    return { ok: true };
  }

  const { history, now } = context;

  history.record(
    { schema: packedChange(undoPatches, redoPatches) },
    mergePolicy(command, options),
    now(),
    scopeOf(command, []),
  );
  publish(context, { schema: next });

  return { ok: true };
}

function dispatchContract(
  context: EditorStoreContext,
  command: ContractCommand,
  options: DispatchOptions | undefined,
): DispatchResult {
  const { schema: baseSchema, contracts: phase } = context.get();

  if (phase.kind !== CONTRACTS_PHASE.ready) {
    return unloadedRefusal();
  }

  let nextDoc: ContractsFile;
  let redoDoc: Patch[];
  let undoDoc: Patch[];

  try {
    [nextDoc, redoDoc, undoDoc] = produceWithPatches(phase.doc, (draft) =>
      applyContractCommand(draft, baseSchema, command),
    );
  } catch (error) {
    return refusalOf(error);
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
    parts.schema = packedChange(undoSchema, redoSchema);
  }

  const { history, now } = context;

  history.record(parts, mergePolicy(command, options), now(), scope);
  const changed: ChangedDocuments = {};

  if (redoSchema.length > 0) {
    changed.schema = nextSchema;
  }

  changed.contracts = { kind: CONTRACTS_PHASE.ready, doc: nextDoc };
  publish(context, changed);

  return { ok: true };
}

/**
 * A step of both documents: the schema first, then the contracts over the new schema, both computed before
 * either is published, so a refusal of either leaves everything as it was. The index is not read: the
 * contracts that are not `ready` are refused whatever the edge's `contractCount` says (Q5). An edge with
 * no records in the document is a step of the schema alone.
 */
function dispatchLinked(context: EditorStoreContext, command: LinkedCommand): DispatchResult {
  const { schema: baseSchema, contracts: phase } = context.get();

  if (phase.kind !== CONTRACTS_PHASE.ready) {
    return unloadedRefusal();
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
    return refusalOf(error);
  }

  const parts: PartPatches = {};

  if (redoSchema.length > 0) {
    parts.schema = packedChange(undoSchema, redoSchema);
  }

  if (redoDoc.length > 0) {
    parts.contracts = { undo: undoDoc, redo: redoDoc };
  }

  if (parts.schema === undefined && parts.contracts === undefined) {
    return { ok: true };
  }

  const { history, now } = context;

  history.record(parts, null, now(), scopeOf(command, redoDoc));
  const changed: ChangedDocuments = {};

  if (parts.schema !== undefined) {
    changed.schema = nextSchema;
  }

  if (parts.contracts !== undefined) {
    changed.contracts = { kind: CONTRACTS_PHASE.ready, doc: nextDoc };
  }

  publish(context, changed);

  return { ok: true };
}

/** A refusal of the model is the answer of `dispatch`; any other error goes on to the caller. */
function refusalOf(error: unknown): DispatchRefused {
  if (error instanceof ModelError) {
    return { ok: false, error };
  }

  throw error;
}

/** The answer to a command that needs the document while it is not `ready`. */
function unloadedRefusal(): DispatchRefused {
  return {
    ok: false,
    error: new ModelError(MODEL_OP_ERROR.contractsUnavailable, 'The contracts are not loaded'),
  };
}

/** The history keeps the patches of the schema packed. */
function packedChange(undo: Patch[], redo: Patch[]): ChangePatches {
  return { undo: packPatches(undo), redo: packPatches(redo) };
}
