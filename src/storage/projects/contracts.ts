import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  ContractsLoad,
  ContractsLoadOptions,
  OwnContractsLoad,
} from '@/common/types/storage/contracts';
import type { ProjectResult } from '@/common/types/storage/project';
import type { ProjectInStorage } from '@/common/types/storage/project-place';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { parseContractsFile } from '@/storage/serialization';
import { placeOf } from './contracts-place';
import { contractsFileOf, isReservedContractsName } from './contracts-sweep';
import { attempt, fail, fromFormat, ok } from './result';
import { writesInProgress } from './write-queue';

// The naming of the file lives in `./contracts-sweep` (first load); this module comes with the first entry into the
// view
export { contractsFileOf, isReservedContractsName };
export { saveContracts } from './contracts-save';
export { setAsideContracts } from './contracts-set-aside';

/**
 * Waits for the writes of the project started before the call. Nothing is ever written.
 * See docs/code/storage.md
 */
export async function loadContracts(
  { adapter, project }: ProjectInStorage,
  schemaId: string,
  options?: ContractsLoadOptions,
): Promise<ProjectResult<ContractsLoad>> {
  // Taken before the first await: a write queued after this call is not this read's business
  const pending = writesInProgress(adapter, project.dir);
  const place = placeOf(adapter, project, schemaId);

  if (!place.ok) {
    return place;
  }

  await pending;
  const text = await readIfPresent(adapter, place.value.path);

  if (!text.ok) {
    return text;
  }

  if (text.value === null) {
    return ok({ kind: CONTRACTS_OWNERSHIP.absent });
  }

  const parsed = parseContractsFile(text.value);

  if (!parsed.ok) {
    return fail(fromFormat(parsed, place.value.path));
  }

  const doc = parsed.data;

  if (doc.schemaId === schemaId) {
    const ours: OwnContractsLoad = { kind: CONTRACTS_OWNERSHIP.ours, doc };

    if (options?.shouldIncludeText) {
      ours.text = text.value;
    }

    return ok(ours);
  }

  const isLive = project.manifest.schemas.some((entry) => entry.id === doc.schemaId);

  return ok({
    kind: isLive ? CONTRACTS_OWNERSHIP.foreign : CONTRACTS_OWNERSHIP.leftover,
    ownerId: doc.schemaId,
  });
}

/** The text of a file, or null when it is not there. */
async function readIfPresent(
  adapter: StorageAdapter,
  path: string,
): Promise<ProjectResult<string | null>> {
  const read = await attempt(path, () => adapter.readText(path));

  if (read.ok) {
    return ok(read.value);
  }

  return read.error.code === PROJECT_ERROR.notFound ? ok(null) : read;
}
