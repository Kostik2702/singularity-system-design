import type { ContractsLoadResult } from '@/common/types/editor/store';
import type { SessionContractsContext } from '@/common/types/features/editor/session-contracts/session-contracts-context';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type {
  ContractsLoad,
  OwnContractsBase,
  OwnContractsLoad,
} from '@/common/types/storage/projects/contracts/contracts';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { CONTRACTS_LOAD_RESULT } from '@/common/constants/editor/contracts-load-result';
import { CONTRACTS_READ_FAILURE } from '@/common/constants/editor/contracts-read-failure';
import { contractCount, hasOrphans } from '@/model/contracts/light';
import { loadContracts } from '@/storage/projects';
import { contractsBlockOf } from '@/features/editor/screen/errors';
import { fileOf, pathOf } from './on-disk';

/** With it the `ours` answer of `loadContracts` carries the mark of the file. */
const MARK_WANTED = { shouldAskMark: true } as const;

/** `null` when the document is there. */
export function joinOrBeginLoad(context: SessionContractsContext): Promise<void> | null {
  const { kind } = context.store.getState().contracts;

  if (kind === CONTRACTS_PHASE.loading) {
    return context.loading ?? Promise.resolve();
  }

  return kind === CONTRACTS_PHASE.ready ? null : beginLoad(context);
}

/** See `SessionContracts.readForExport` in docs/code/contracts-state.md. */
export async function readForExport(
  context: SessionContractsContext,
): Promise<ProjectResult<ContractsFile | null>> {
  const { storage, queue, store, schemaId } = context;
  const phase = store.getState().contracts;

  if (phase.kind === CONTRACTS_PHASE.ready) {
    return { ok: true, value: phase.doc };
  }

  const project = queue.project();
  const result = await loadContracts({ adapter: storage, project }, schemaId);

  if (!result.ok) {
    return result;
  }

  const loaded = result.value;
  const path = pathOf(context, project);

  if (loaded.kind === CONTRACTS_OWNERSHIP.ours) {
    return { ok: true, value: loaded.doc };
  }

  if (loaded.kind === CONTRACTS_OWNERSHIP.foreign) {
    return {
      ok: false,
      error: { code: PROJECT_ERROR.schemaMismatch, path, schemaId: loaded.ownerId },
    };
  }

  return countIndexedContracts(context) > 0
    ? { ok: false, error: { code: PROJECT_ERROR.notFound, path } }
    : { ok: true, value: null };
}

function beginLoad(context: SessionContractsContext): Promise<void> {
  const token = context.store.getState().beginContractsLoad();

  context.active = token;
  const run: Promise<void> = readIntoStore(context, token).finally(() => {
    if (context.loading === run) {
      context.loading = null;
    }

    if (context.active === token) {
      context.active = null;
    }
  });

  context.loading = run;

  return run;
}

async function readIntoStore(context: SessionContractsContext, token: number): Promise<void> {
  const { storage, queue, store, schemaId, isCurrent } = context;
  const project = queue.project();
  let result: ProjectResult<ContractsLoad>;

  try {
    result = await loadContracts({ adapter: storage, project }, schemaId, MARK_WANTED);
  } catch {
    // A phase left in `loading` could not be retried
    result = { ok: false, error: { code: PROJECT_ERROR.io, path: pathOf(context, project) } };
  }

  // The session is gone, or the user went back and the load was cancelled: nothing of it reaches
  // the store
  if (!isCurrent() || context.active !== token) {
    return;
  }

  context.told = fileOf(context, project);
  const settled: ContractsLoadResult = result.ok
    ? acceptFile(context, project, result.value)
    : { kind: CONTRACTS_LOAD_RESULT.blocked, block: contractsBlockOf(result.error, project) };

  store.getState().settleContractsLoad(token, settled);

  if (result.ok && result.value.kind === CONTRACTS_OWNERSHIP.ours) {
    rememberRead(context, project, result.value);
  }
}

/**
 * The base holds the document as the store has it, without the contracts of other edges; that the
 * file holds some is remembered aside.
 */
function rememberRead(
  context: SessionContractsContext,
  project: Project,
  { doc, mark }: OwnContractsLoad,
): void {
  const { contracts, knownEdges } = context.store.getState();

  if (contracts.kind !== CONTRACTS_PHASE.ready) {
    return;
  }

  const file = fileOf(context, project);
  const base: OwnContractsBase = {
    kind: CONTRACTS_OWNERSHIP.ours,
    file,
    mark: mark ?? null,
    doc: contracts.doc,
  };

  if (hasOrphans(doc, knownEdges())) {
    base.hasDropped = true;
  }

  context.base = base;
}

/** Sets the base of the next write where nothing of the file enters the view. */
function acceptFile(
  context: SessionContractsContext,
  project: Project,
  loaded: ContractsLoad,
): ContractsLoadResult {
  const path = pathOf(context, project);

  switch (loaded.kind) {
    case CONTRACTS_OWNERSHIP.ours:
      return { kind: CONTRACTS_LOAD_RESULT.doc, doc: loaded.doc };

    case CONTRACTS_OWNERSHIP.foreign:
      return {
        kind: CONTRACTS_LOAD_RESULT.blocked,
        block: { code: CONTRACTS_READ_FAILURE.foreign, path, ownerId: loaded.ownerId },
      };
    case CONTRACTS_OWNERSHIP.leftover:
      // The file of a schema that is not in the project is read as absent; the first write replaces
      // it after a copy
      context.base = loaded;

      return { kind: CONTRACTS_LOAD_RESULT.absent, path };
    case CONTRACTS_OWNERSHIP.absent:
      context.base = { kind: CONTRACTS_OWNERSHIP.absent };

      return { kind: CONTRACTS_LOAD_RESULT.absent, path };
  }
}

function countIndexedContracts(context: SessionContractsContext): number {
  const { edges } = context.store.getState().schema;

  let count = 0;

  for (const edge of edges) {
    count += contractCount(edge);
  }

  return count;
}
