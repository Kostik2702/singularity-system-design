import type { ContractsPhase } from '../../../common/types/editor/store';
import type { LazySessionContractsContext } from '../../../common/types/features/editor/lazy-session-contracts-context';
import type {
  SessionContracts,
  SessionContractsOptions,
  SessionContractsParts,
} from '../../../common/types/features/editor/session-contracts';
import type { ContractsFile } from '../../../common/types/model/contracts/contracts-file';
import type { ProjectResult } from '../../../common/types/storage/project';
import { PROJECT_ERROR } from '../../../common/constants/storage/project-error';
import { contractsFileOf } from '../../../storage/projects';

/**
 * `createSessionContracts` behind `import()` (NFR-07): the code of the contracts part of a session (and the
 * storage code it uses) comes with the first `enter`, `startOver`, `readForExport` or write of C, and not
 * with the editor. Nothing of C is read or written before that, as before (NFR-23).
 */
export function createLazySessionContracts(
  options: SessionContractsOptions,
): SessionContractsParts {
  const context: LazySessionContractsContext = {
    options,
    loading: null,
    loaded: null,
    wanted: false,
    entering: null,
  };
  const enter = () => enterWhenLoaded(context);

  const contracts: SessionContracts = {
    enter,
    leave: () => leaveIfLoaded(context),
    retry: enter,
    startOver: (refused) => withParts(context, (parts) => parts.contracts.startOver(refused)),
    readForExport: () => readForExportWhenLoaded(context),
    withContracts: (run) => runWhenLoaded(context, run),
  };

  return { contracts, write: (...args) => withParts(context, (parts) => parts.write(...args)) };
}

function loadParts(context: LazySessionContractsContext): Promise<SessionContractsParts> {
  context.loading ??= import('./session-contracts').then(
    (module) => {
      context.loaded = module.createSessionContracts(context.options);

      return context.loaded;
    },
    (error: unknown) => {
      context.loading = null;

      throw error;
    },
  );

  return context.loading;
}

function enterWhenLoaded(context: LazySessionContractsContext): Promise<void> {
  context.wanted = true;

  if (context.loaded) {
    return context.loaded.contracts.enter();
  }

  context.entering ??= loadParts(context)
    .then((parts) => (context.wanted ? parts.contracts.enter() : undefined))
    .finally(() => {
      context.entering = null;
    });

  return context.entering;
}

function leaveIfLoaded(context: LazySessionContractsContext): void {
  context.wanted = false;
  // not loaded: no phase of C was ever begun, there is nothing to cancel or release
  context.loaded?.contracts.leave();
}

/**
 * Runs `run` on the session part. Once the code is loaded this is a plain call: an operation that starts in
 * the same task as another one is queued in the project queue in the order it started, as before the split
 * (the order of the writes of the queue is part of its contract). `write` and `startOver` need the loaded
 * code only after `enter` has brought it (a phase `ready` or `blocked` exists only then), so the branch that
 * waits for the code is for a caller that never entered.
 */
function withParts<T>(
  context: LazySessionContractsContext,
  run: (parts: SessionContractsParts) => Promise<T>,
): Promise<T> {
  return context.loaded ? run(context.loaded) : loadParts(context).then(run);
}

/**
 * The loader of a command from the schema view (`SessionContracts.withContracts`). Only a chunk that does
 * not come gives `null`: an exception of `run` or of the part is not swallowed, and there is no entry to
 * cancel, so a `leave` meanwhile changes nothing here.
 */
async function runWhenLoaded<T>(
  context: LazySessionContractsContext,
  run: (phase: ContractsPhase) => T,
): Promise<T | null> {
  let parts: SessionContractsParts;

  try {
    parts = context.loaded ?? (await loadParts(context));
  } catch {
    return null;
  }

  return parts.contracts.withContracts(run);
}

function readForExportWhenLoaded(
  context: LazySessionContractsContext,
): Promise<ProjectResult<ContractsFile | null>> {
  // a chunk that does not come is an error of the read like any other, not an exception (Q1)
  return withParts(context, (parts) => parts.contracts.readForExport()).catch(() => ({
    ok: false as const,
    error: { code: PROJECT_ERROR.io, path: contractsPathOf(context.options) },
  }));
}

/** The path `session-contracts` names for an `io` block: the contracts file of the schema. */
function contractsPathOf(options: SessionContractsOptions): string {
  const { storage, queue, schemaId } = options;
  const project = queue.project();
  const entry = project.manifest.schemas.find((e) => e.id === schemaId);

  return storage.join(project.dir, contractsFileOf(entry?.file ?? ''));
}
