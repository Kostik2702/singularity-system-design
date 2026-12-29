import type { ContractsPhase } from '../../../common/types/editor/store';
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
  let loading: Promise<SessionContractsParts> | null = null;
  let loaded: SessionContractsParts | null = null;
  /** `enter` came and `leave` did not: a `leave` that comes while the code is still loading cancels the entry. */
  let wanted = false;

  const load = (): Promise<SessionContractsParts> => {
    loading ??= import('./session-contracts').then(
      (module) => (loaded = module.createSessionContracts(options)),
      (error: unknown) => {
        loading = null;

        throw error;
      },
    );

    return loading;
  };

  /** The entry that waits for the code: an `enter` that comes meanwhile is the same promise, as while loading. */
  let entering: Promise<void> | null = null;

  const enter = (): Promise<void> => {
    wanted = true;

    if (loaded) {
      return loaded.contracts.enter();
    }

    entering ??= load()
      .then((parts) => (wanted ? parts.contracts.enter() : undefined))
      .finally(() => {
        entering = null;
      });

    return entering;
  };

  /**
   * Runs `run` on the session part. Once the code is loaded this is a plain call: an operation that starts in
   * the same task as another one is queued in the project queue in the order it started, as before the split
   * (the order of the writes of the queue is part of its contract). `write` and `startOver` need the loaded
   * code only after `enter` has brought it (a phase `ready` or `blocked` exists only then), so the branch that
   * waits for the code is for a caller that never entered.
   */
  const withParts = <T>(run: (parts: SessionContractsParts) => Promise<T>): Promise<T> =>
    loaded ? run(loaded) : load().then(run);

  /**
   * The loader of a command from the schema view (`SessionContracts.withContracts`). Only a chunk that does
   * not come gives `null`: an exception of `run` or of the part is not swallowed, and there is no entry to
   * cancel, so a `leave` meanwhile changes nothing here.
   */
  const withContracts = async <T>(run: (phase: ContractsPhase) => T): Promise<T | null> => {
    let parts: SessionContractsParts;

    try {
      parts = loaded ?? (await load());
    } catch {
      return null;
    }

    return parts.contracts.withContracts(run);
  };

  /** The path `session-contracts` names for an `io` block: the contracts file of the schema. */
  const contractsPath = (): string => {
    const { storage, queue, schemaId } = options;
    const project = queue.project();
    const entry = project.manifest.schemas.find((e) => e.id === schemaId);

    return storage.join(project.dir, contractsFileOf(entry?.file ?? ''));
  };

  const contracts: SessionContracts = {
    enter,
    leave: () => {
      wanted = false;
      // not loaded: no phase of C was ever begun, there is nothing to cancel or release
      loaded?.contracts.leave();
    },
    retry: enter,
    startOver: (refused) => withParts((parts) => parts.contracts.startOver(refused)),
    // a chunk that does not come is an error of the read like any other, not an exception (Q1)
    readForExport: (): Promise<ProjectResult<ContractsFile | null>> =>
      withParts((parts) => parts.contracts.readForExport()).catch(() => ({
        ok: false as const,
        error: { code: PROJECT_ERROR.io, path: contractsPath() },
      })),
    withContracts,
  };

  return { contracts, write: (...args) => withParts((parts) => parts.write(...args)) };
}
