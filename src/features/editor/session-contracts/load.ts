import type { ContractsLoadResult } from '../../../common/types/editor/store';
import type { SessionContractsContext } from '../../../common/types/features/editor/session-contracts-context';
import type { ContractsFile } from '../../../common/types/model/contracts/contracts-file';
import type { ContractsLoad } from '../../../common/types/storage/contracts';
import type { Project, ProjectResult } from '../../../common/types/storage/project';
import { CONTRACTS_PHASE } from '../../../common/constants/editor/contracts-phase';
import { CONTRACTS_OWNERSHIP } from '../../../common/constants/storage/contracts-ownership';
import { PROJECT_ERROR } from '../../../common/constants/storage/project-error';
import { CONTRACTS_LOAD_RESULT } from '../../../common/constants/editor/contracts-load-result';
import { CONTRACTS_READ_FAILURE } from '../../../common/constants/editor/contracts-read-failure';
import { contractCount, holdsOrphans } from '../../../model/contracts/light';
import { loadContracts } from '../../../storage/projects';
import { contractsBlockOf } from '../screen/errors';
import { fileOf, noteFileText, oursAt, pathOf } from './on-disk';

/** The `withText` of `loadContracts`: the answer `ours` carries the text of the file. */
const IS_TEXT_WANTED = true;

/** Joins the load that runs or begins one; null when the document is there. */
export function joinOrBeginLoad(context: SessionContractsContext): Promise<void> | null {
  const { kind } = context.store.getState().contracts;

  if (kind === CONTRACTS_PHASE.loading) {
    return context.loading ?? Promise.resolve();
  }

  return kind === CONTRACTS_PHASE.ready ? null : beginLoad(context);
}

/** The document of the store when it is `ready`, else a read around the store (`SessionContracts.readForExport`). */
export async function readForExport(
  context: SessionContractsContext,
): Promise<ProjectResult<ContractsFile | null>> {
  const { storage, queue, store, schemaId } = context;
  const phase = store.getState().contracts;

  if (phase.kind === CONTRACTS_PHASE.ready) {
    return { ok: true, value: phase.doc };
  }

  const project = queue.project();
  const result = await loadContracts(storage, project, schemaId);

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
    result = await loadContracts(storage, project, schemaId, IS_TEXT_WANTED);
  } catch {
    // a phase left in `loading` could not be retried
    result = { ok: false, error: { code: PROJECT_ERROR.io, path: pathOf(context, project) } };
  }

  // the session is gone, or the user went back and the load was cancelled: nothing of it reaches the store
  if (!isCurrent() || context.active !== token) {
    return;
  }

  context.told = fileOf(context, project);
  const settled: ContractsLoadResult = result.ok
    ? acceptFile(context, project, result.value)
    : { kind: CONTRACTS_LOAD_RESULT.blocked, block: contractsBlockOf(result.error, project) };

  store.getState().settleContractsLoad(token, settled);
}

/** What the store is told of a file that was read; the base of the next write is set by it. */
function acceptFile(
  context: SessionContractsContext,
  project: Project,
  loaded: ContractsLoad,
): ContractsLoadResult {
  const path = pathOf(context, project);

  switch (loaded.kind) {
    case CONTRACTS_OWNERSHIP.ours: {
      const known = context.store.getState().knownEdges();

      noteFileText(context, loaded.text, holdsOrphans(loaded.doc, known));
      context.base = oursAt(context, project);

      return { kind: CONTRACTS_LOAD_RESULT.doc, doc: loaded.doc };
    }

    case CONTRACTS_OWNERSHIP.foreign:
      return {
        kind: CONTRACTS_LOAD_RESULT.blocked,
        block: { code: CONTRACTS_READ_FAILURE.foreign, path, ownerId: loaded.ownerId },
      };
    case CONTRACTS_OWNERSHIP.leftover:
      // the file of a schema that is not in the project is read as absent; the first write replaces it after a copy
      context.base = loaded;

      return { kind: CONTRACTS_LOAD_RESULT.absent, path };
    case CONTRACTS_OWNERSHIP.absent:
      context.base = { kind: CONTRACTS_OWNERSHIP.absent };

      return { kind: CONTRACTS_LOAD_RESULT.absent, path };
  }
}

/** How many contracts the index of the schema promises. */
function countIndexedContracts(context: SessionContractsContext): number {
  const { edges } = context.store.getState().schema;

  let count = 0;

  for (const edge of edges) {
    count += contractCount(edge);
  }

  return count;
}
