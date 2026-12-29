import type { StorageAdapter } from '../../common/types/storage/adapter';
import type { ContractsLoad, OwnContractsLoad } from '../../common/types/storage/contracts';
import type { Project, ProjectResult } from '../../common/types/storage/project';
import { CONTRACTS_OWNERSHIP } from '../../common/constants/storage/contracts-ownership';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { parseContractsFile } from '../serialization';
import { placeOf } from './contracts-place';
import { contractsFileOf, isReservedContractsName } from './contracts-sweep';
import { attempt, fail, fromFormat, ok } from './result';
import { writesInProgress } from './write-queue';

// the naming of the file lives in `./contracts-sweep` (first load); this module comes with the first entry into the view
export { contractsFileOf, isReservedContractsName };
export { saveContracts } from './contracts-save';
export { setAsideContracts } from './contracts-set-aside';

/**
 * Reads the contracts file of the schema.
 *
 * Waits for the writes of the project started before the call (as `loadSchema`). Outcomes: `ours`, `absent`,
 * `leftover` (file of a schema that is gone), `foreign` (file of another live schema). With `withText` the answer
 * `ours` carries the text of the file. Errors: `corrupt`, `newer_version`, `io`, `schema_not_found`, `unsafe_path`, `contracts_path_conflict`. Nothing is ever written.
 */
export async function loadContracts(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  withText?: true,
): Promise<ProjectResult<ContractsLoad>> {
  // taken before the first await: a write queued after this call is not this read's business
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

    if (withText) {
      ours.text = text.value;
    }

    return ok(ours);
  }

  const live = project.manifest.schemas.some((entry) => entry.id === doc.schemaId);

  return ok({
    kind: live ? CONTRACTS_OWNERSHIP.foreign : CONTRACTS_OWNERSHIP.leftover,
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
