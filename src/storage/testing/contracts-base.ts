import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  ContractsBase,
  ContractsWriteFailure,
} from '@/common/types/storage/projects/contracts/contracts';
import type { Project } from '@/common/types/storage/projects/project';
import { contractsFileOf, loadContracts } from '@/storage/projects/contracts/contracts';
import { unwrap } from './results';

/** What a window that reads the contracts of the schema now knows of the file. */
export async function readBase(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
): Promise<ContractsBase> {
  const loaded = unwrap(
    await loadContracts({ adapter, project }, schemaId, { shouldAskMark: true }),
  );

  if (loaded.kind !== 'ours') {
    if (loaded.kind === 'foreign') {
      throw new Error(`the file is of the live schema ${loaded.ownerId}`);
    }

    return loaded;
  }

  const entry = project.manifest.schemas.find((candidate) => candidate.id === schemaId);

  if (entry === undefined) {
    throw new Error(`the schema ${schemaId} is not in the project`);
  }

  const file = contractsFileOf(entry.file);

  return { kind: 'ours', file, mark: loaded.mark ?? null, doc: loaded.doc };
}

/** A window that knows `doc` at `file` and could not ask the mark: every write reads the file. */
export function unmarkedBase(
  doc: ContractsFile,
  file = 'schemas/orders.contracts.json',
): ContractsBase {
  return { kind: 'ours', file, mark: null, doc };
}

/** The base a write answered with; fails the test when it learnt nothing. */
export function learnedBase({ base }: Pick<ContractsWriteFailure, 'base'>): ContractsBase {
  if (base === undefined) {
    throw new Error('the write answered without a base');
  }

  return base;
}
