import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  ContractsPlace,
  ContractsWritePlace,
  UnrecordedWritePlace,
} from '@/common/types/storage/projects/contracts/contracts';
import type {
  PlaceQuery,
  RefusedPlace,
  SheetQuestion,
} from '@/common/types/storage/projects/contracts/place';
import type {
  Project,
  ProjectError,
  ProjectFailure,
  ProjectResult,
} from '@/common/types/storage/projects/project';
import type { SchemaInStorage } from '@/common/types/storage/projects/project-place';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import { parseContractsFile } from '@/storage/serialization';
import { lostSchemas, readManifestOnDisk, withLost } from '@/storage/projects/manifest/manifest';
import { fail, ok } from '@/storage/projects/result';
import { markNewerSheet, refusalOfSheetFile } from '@/storage/projects/schema/sheet-refusal';
import { locate, requireEntry } from '@/storage/projects/schema/schema-path';
import { newerVersion, readFileIfPresent } from './read';
import { contractsFileOf, hasSchemaId, ownerOfCandidate, pathKey } from './sweep';

/**
 * Where the contracts file of the schema is. A path that is the file of a schema, or the contracts
 * file of another entry, is refused before any read or write: it is never read as contracts or
 * overwritten.
 */
export function placeOf(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
): ProjectResult<ContractsPlace> {
  const located = locate(adapter, project, schemaId);

  if (!located.ok) {
    return located;
  }

  const { entry } = located.value;
  const file = contractsFileOf(entry.file);
  const path = adapter.join(project.dir, file);
  const owner = ownerOfPath(project, file);

  if (owner !== undefined) {
    return fail({
      code: PROJECT_ERROR.contractsPathConflict,
      path,
      foreignAt: DOC_PART.contracts,
      ownerName: owner.name,
      ownerId: owner.id,
    });
  }

  // Two entries whose contracts files are one file: neither reads nor writes it, whatever the order of the entries
  const twin = twinOfContracts(project, schemaId, file);

  if (twin !== undefined) {
    return fail({
      code: PROJECT_ERROR.contractsPathConflict,
      path,
      foreignAt: DOC_PART.contracts,
      ownerName: twin.name,
      ownerId: twin.id,
      clash: DOC_PART.contracts,
      ownerFile: twin.file,
    });
  }

  return ok({ file, path });
}

/**
 * The place for a write, by `project.json` as it lies now: the manifest in memory may be stale.
 * An unreadable one is refused; merging it is left to `writeChangedManifest`.
 * See docs/code/storage.md
 */
export async function placeWithDiskEntries(
  query: PlaceQuery,
  inMemory: ContractsPlace,
): Promise<ProjectResult<UnrecordedWritePlace>> {
  const { adapter, project, schemaId } = query;
  const onDisk = await readManifestOnDisk(adapter, project.dir, project.manifest.id);

  if (!onDisk.ok) {
    return onDisk;
  }

  const mine = requireEntry(project.manifest.schemas, schemaId);
  const disk = onDisk.value;

  if (disk === null) {
    const { schemas } = project.manifest;
    const found = { ...inMemory, schemaFile: mine.file, live: schemas, hasSeenEntry: false };

    return askSheet(query, found, { isGone: false });
  }

  return placeByDisk(query, disk, mine);
}

/** The place by the `project.json` that is there: `mine`, the entry of memory, stands in when it has none. */
async function placeByDisk(
  query: PlaceQuery,
  disk: Project['manifest'],
  mine: ProjectSchemaEntry,
): Promise<ProjectResult<UnrecordedWritePlace>> {
  const { adapter, project, schemaId } = query;
  const entry = disk.schemas.find((candidate) => candidate.id === schemaId);
  const live = entry ? disk.schemas : [...disk.schemas, mine];
  const { file: schemaFile } = entry ?? mine;
  const isGone = entry === undefined;
  // A schema that is gone is asked of its file before its path, so that a refused path can say the loss too
  const owner = isGone
    ? await ownerOfCandidate({ adapter, dir: project.dir }, schemaFile, schemaId)
    : undefined;
  const place = placeOf(
    adapter,
    { ...project, manifest: { ...project.manifest, schemas: live } },
    schemaId,
  );

  if (!place.ok) {
    return refusedPlace(query, disk, { refusal: place, owner });
  }

  const found: ContractsWritePlace = {
    ...place.value,
    schemaFile,
    live,
    hasSeenEntry: entry !== undefined,
  };

  return toldOfLoss(query, disk, await askSheet(query, found, { isGone, read: owner }));
}

// A path refused for a schema that is gone says the loss too, unless its file is still its own
function refusedPlace(
  query: PlaceQuery,
  disk: Project['manifest'],
  { refusal, owner }: RefusedPlace,
): ProjectFailure | Promise<ProjectResult<never>> {
  const isLost = owner?.ok === true && owner.value.kind !== SCHEMA_OWNER.own;

  return isLost && refusal.error.code === PROJECT_ERROR.contractsPathConflict
    ? toldOfLoss(query, disk, fail(lostBy(refusal.error)))
    : refusal;
}

// A refusal the loss led to names every schema that is lost
async function toldOfLoss<Result extends ProjectResult<unknown>>(
  { adapter, project }: PlaceQuery,
  disk: Project['manifest'],
  result: Result,
) {
  return !result.ok && result.error.isSchemaLost
    ? withLost(result, await lostSchemas({ adapter, dir: project.dir }, project.manifest, disk))
    : result;
}

// The last question of every place: the schema file, read once
async function askSheet(
  query: PlaceQuery,
  found: ContractsWritePlace,
  { isGone, read }: SheetQuestion,
): Promise<ProjectResult<UnrecordedWritePlace>> {
  const { adapter, project, schemaId, isBesideOwn } = query;
  const owner =
    read ?? (await ownerOfCandidate({ adapter, dir: project.dir }, found.schemaFile, schemaId));

  if (isBesideOwn && owner.ok && owner.value.kind === SCHEMA_OWNER.absent) {
    const beside = await holdsOwnContracts(adapter, found.path, schemaId);

    if (!beside.ok) {
      return beside;
    }

    if (beside.value) {
      return ok({ ...found, isUnrecorded: true as const });
    }
  }

  const { schemaFile } = found;
  const checked = await checkSchemaFile(query, schemaFile, { isGone, read: owner });

  return checked.ok ? ok(found) : checked;
}

/**
 * Judges by one read of the schema file, as a save of the schema would be accepted, so that no half
 * of a linked step lands on disk. See docs/code/storage.md
 */
async function checkSchemaFile(
  { adapter, project, schemaId }: SchemaInStorage,
  file: string,
  { isGone, read }: SheetQuestion,
): Promise<ProjectResult<void>> {
  const owner = read ?? (await ownerOfCandidate({ adapter, dir: project.dir }, file, schemaId));

  if (!owner.ok) {
    return markNewerSheet(owner);
  }

  // Before the refusal by the file: the sheet of a schema that is gone goes under a free name
  if (
    owner.value.kind === SCHEMA_OWNER.absent ||
    (isGone && owner.value.kind === SCHEMA_OWNER.unknown)
  ) {
    return fail(lostBy({ code: PROJECT_ERROR.schemaNotFound, path: project.dir, schemaId }));
  }

  const refusal = refusalOfSheetFile(owner.value, adapter.join(project.dir, file));

  if (refusal !== null) {
    return fail(isGone ? lostBy(refusal) : refusal);
  }

  return ok(undefined);
}

/**
 * Whether the contracts of the schema lie at `path`: a file that parses and names it. A file of a
 * newer version that names it is refused (`newer_version`).
 */
async function holdsOwnContracts(
  adapter: StorageAdapter,
  path: string,
  schemaId: string,
): Promise<ProjectResult<boolean>> {
  const read = await readFileIfPresent(adapter, path);

  if (!read.ok) {
    return read;
  }

  if (read.value === null) {
    return ok(false);
  }

  const parsed = parseContractsFile(read.value.text);

  if (parsed.ok) {
    return ok(parsed.data.schemaId === schemaId);
  }

  const newer = newerVersion(parsed, path);

  if (newer === null || !hasSchemaId(read.value.bytes, schemaId)) {
    return ok(false);
  }

  return fail({ ...newer, foreignAt: DOC_PART.contracts });
}

function ownerOfPath(
  project: Project,
  file: string,
): Pick<ProjectSchemaEntry, 'id' | 'name'> | undefined {
  const wanted = pathKey(file);

  return project.manifest.schemas.find((entry) => pathKey(entry.file) === wanted);
}

/** Another entry of `project.json` whose contracts file is this path. */
function twinOfContracts(
  project: Project,
  schemaId: string,
  file: string,
): Pick<ProjectSchemaEntry, 'id' | 'name' | 'file'> | undefined {
  const wanted = pathKey(file);

  return project.manifest.schemas.find(
    (entry) => entry.id !== schemaId && pathKey(contractsFileOf(entry.file)) === wanted,
  );
}

/** A refusal that the loss of the schema led to: it says so (`ProjectError.isSchemaLost`). */
export function lostBy(error: ProjectError): ProjectError {
  return { ...error, isSchemaLost: true };
}
