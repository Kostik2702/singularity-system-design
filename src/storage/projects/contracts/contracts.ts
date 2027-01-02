import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  ContractsLoad,
  ContractsLoadOptions,
  OwnContractsLoad,
} from '@/common/types/storage/projects/contracts/contracts';
import type { ProjectResult } from '@/common/types/storage/projects/project';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { parseContractsFile } from '@/storage/serialization';
import { attempt, fail, fromFormat, ok } from '@/storage/projects/result';
import { writesInProgress } from '@/storage/projects/write-queue';
import { placeOf } from './place';
import { askMark } from './read';
import { contractsFileOf, isReservedContractsName } from './sweep';

// The naming of the file lives in `./sweep` (first load); this module comes with the first entry into the
// view
export { contractsFileOf, isReservedContractsName };
export { saveContracts } from './save';
export { setAsideContracts } from './set-aside';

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
  let mark: string | null | undefined;

  // Before the read: a file changed between the two is read once more, not lost
  if (options?.shouldAskMark) {
    mark = await askMark(adapter, place.value.path);
  }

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
    return ok(ownLoad(doc, mark, parsed.hasRepeatedKey));
  }

  const isLive = project.manifest.schemas.some((entry) => entry.id === doc.schemaId);

  return ok({
    kind: isLive ? CONTRACTS_OWNERSHIP.foreign : CONTRACTS_OWNERSHIP.leftover,
    ownerId: doc.schemaId,
  });
}

/** `mark` undefined: it was not asked. */
function ownLoad(
  doc: ContractsFile,
  mark: string | null | undefined,
  hasRepeatedKey: true | undefined,
): OwnContractsLoad {
  const ours: OwnContractsLoad = { kind: CONTRACTS_OWNERSHIP.ours, doc };

  if (mark !== undefined) {
    // No mark with a repeated key: the first write has to read the file, and it copies it
    ours.mark = hasRepeatedKey ? null : mark;
  }

  return ours;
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
