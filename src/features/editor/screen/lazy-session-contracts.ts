import type { ContractsPhase } from '@/common/types/editor/store';
import type { LazySessionContractsContext } from '@/common/types/features/editor/lazy-session-contracts-context';
import type {
  SessionContracts,
  SessionContractsOptions,
  SessionContractsParts,
} from '@/common/types/features/editor/session-contracts';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ProjectResult } from '@/common/types/storage/project';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { contractsFileOf } from '@/storage/projects';

/**
 * Keeps the contracts code of a session out of the first load: it comes with the first `enter`,
 * `startOver`, `readForExport` or contracts write. See docs/code/editing-session.md.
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
  // not loaded: no phase of the contracts was ever begun, there is nothing to cancel or release
  context.loaded?.contracts.leave();
}

/**
 * A plain call once the code is loaded: operations of one task must enter the project queue in the
 * order they started. Only a caller that never entered waits for the code.
 */
function withParts<T>(
  context: LazySessionContractsContext,
  run: (parts: SessionContractsParts) => Promise<T>,
): Promise<T> {
  return context.loaded ? run(context.loaded) : loadParts(context).then(run);
}

/**
 * Only a chunk that does not come gives `null`: an exception of `run` is not swallowed. There is no
 * entry to cancel, so a `leave` meanwhile changes nothing.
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
  // a chunk that does not come is an error of the read like any other, not an exception
  return withParts(context, (parts) => parts.contracts.readForExport()).catch(() => ({
    ok: false as const,
    error: { code: PROJECT_ERROR.io, path: contractsPathOf(context.options) },
  }));
}

/** The same path as `session-contracts` names for an `io` block. */
function contractsPathOf(options: SessionContractsOptions): string {
  const { storage, queue, schemaId } = options;
  const project = queue.project();
  const entry = project.manifest.schemas.find((e) => e.id === schemaId);

  return storage.join(project.dir, contractsFileOf(entry?.file ?? ''));
}
