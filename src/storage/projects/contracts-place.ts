import type { ProjectSchemaEntry } from '../../common/types/model/schema/project-file';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import type {
  ContractsPlace,
  ContractsWritePlace,
  UnrecordedWritePlace,
} from '../../common/types/storage/contracts';
import type { PlaceQuery } from '../../common/types/storage/contracts-place';
import type { SchemaOwner } from '../../common/types/storage/contracts-sweep';
import type {
  Project,
  ProjectError,
  ProjectFailure,
  ProjectResult,
} from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { DOC_PART } from '../../common/constants/model/doc-part';
import { SCHEMA_OWNER } from '../../common/constants/storage/schema-owner';
import { parseContractsFile } from '../serialization';
import { newerVersion, readFileIfPresent } from './contracts-read';
import { contractsFileOf, namesSchema, ownerOfCandidate, pathKey } from './contracts-sweep';
import { lostSchemas, readManifestOnDisk, withLost } from './manifest';
import { fail, ok } from './result';
import { locate } from './schema-path';

/**
 * Where the contracts file of the schema is. A path that is the file of a schema of `project.json`, or the contracts
 * file of another entry (`clash: 'contracts'`), is refused before anything is read or written (3.2.2): it is never
 * read as contracts and never overwritten.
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

  const entry = project.manifest.schemas[located.value.index]!;
  const file = contractsFileOf(entry.file);
  const path = adapter.join(project.dir, file);
  const owner = ownerOfPath(project, file);

  if (owner !== undefined) {
    return fail({
      code: PROJECT_ERROR.contractsPathConflict,
      path,
      ownerName: owner.name,
      ownerId: owner.id,
    });
  }

  // two entries whose contracts files are one file: neither reads nor writes it, whatever the order of the entries
  const twin = twinOfContracts(project, schemaId, file);

  if (twin !== undefined) {
    return fail({
      code: PROJECT_ERROR.contractsPathConflict,
      path,
      ownerName: twin.name,
      ownerId: twin.id,
      clash: DOC_PART.contracts,
      ownerFile: twin.file,
    });
  }

  return ok({ file, path });
}

/**
 * The place of C for a write, once `placeOf` passed on the manifest in memory. `project.json` may say otherwise by
 * now, so it is read and the place is worked out by it: the file of the schema is the one it names, and the paths it
 * gives to other schemas are refused. A schema that has no entry there keeps the file of memory. The schema file is
 * asked last, with or without `project.json` (`checkSchemaFile`). The project in memory is not changed here (`writeManifest` merges it). A `project.json` that
 * cannot be read or parsed is refused (`manifest_unreadable`), as `writeManifest` does: this is the place before C
 * and its copy are written. `besideOwn`: a schema whose file is not there, while its contracts file lies at the path,
 * is not refused but answered with `unrecorded` (G-26).
 */
export async function placeWithDiskEntries(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  inMemory: ContractsPlace,
  besideOwn = false,
): Promise<ProjectResult<UnrecordedWritePlace>> {
  const onDisk = await readManifestOnDisk(adapter, project.dir, project.manifest.id);

  if (!onDisk.ok) {
    return onDisk;
  }

  const query: PlaceQuery = { adapter, project, schemaId, besideOwn };
  const mine = project.manifest.schemas.find((e) => e.id === schemaId)!;
  const disk = onDisk.value;

  if (disk === null) {
    const { schemas } = project.manifest;
    const found = { ...inMemory, schemaFile: mine.file, live: schemas, seen: false };

    return askSheet(query, found, false);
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
  const entry = disk.schemas.find((e) => e.id === schemaId);
  const live = entry ? disk.schemas : [...disk.schemas, mine];
  const { file: schemaFile } = entry ?? mine;
  const gone = entry === undefined;
  // a schema that is gone is asked of its file before its path, so that a refused path can say the loss too
  const owner = gone
    ? await ownerOfCandidate(adapter, project.dir, schemaFile, schemaId)
    : undefined;
  const place = placeOf(
    adapter,
    { ...project, manifest: { ...project.manifest, schemas: live } },
    schemaId,
  );

  if (!place.ok) {
    return refusedPlace(query, disk, place, owner);
  }

  const found: ContractsWritePlace = {
    ...place.value,
    schemaFile,
    live,
    seen: entry !== undefined,
  };

  return toldOfLoss(query, disk, await askSheet(query, found, gone, owner));
}

// a path refused for a schema that is gone says the loss too, unless its file is still its own
function refusedPlace(
  query: PlaceQuery,
  disk: Project['manifest'],
  place: ProjectFailure,
  owner: ProjectResult<SchemaOwner> | undefined,
): ProjectFailure | Promise<ProjectResult<never>> {
  const lost = owner?.ok === true && owner.value.kind !== SCHEMA_OWNER.own;

  return lost && place.error.code === PROJECT_ERROR.contractsPathConflict
    ? toldOfLoss(query, disk, fail(lostBy(place.error)))
    : place;
}

// a refusal the loss led to names every schema that is lost (SSD-835)
async function toldOfLoss<R extends ProjectResult<unknown>>(
  { adapter, project }: PlaceQuery,
  disk: Project['manifest'],
  result: R,
) {
  return !result.ok && result.error.schemaLost
    ? withLost(result, await lostSchemas(adapter, project.dir, project.manifest, disk))
    : result;
}

// the last question of every place: the schema file, read once
async function askSheet(
  { adapter, project, schemaId, besideOwn }: PlaceQuery,
  found: ContractsWritePlace,
  gone: boolean,
  read?: ProjectResult<SchemaOwner>,
): Promise<ProjectResult<UnrecordedWritePlace>> {
  const owner = read ?? (await ownerOfCandidate(adapter, project.dir, found.schemaFile, schemaId));

  if (besideOwn && owner.ok && owner.value.kind === SCHEMA_OWNER.absent) {
    const beside = await holdsOwnContracts(adapter, found.path, schemaId);

    if (!beside.ok) {
      return beside;
    }

    if (beside.value) {
      return ok({ ...found, unrecorded: true as const });
    }
  }

  const { schemaFile } = found;
  const checked = await checkSchemaFile(adapter, project, schemaId, schemaFile, gone, owner);

  return checked.ok ? ok(found) : checked;
}

/**
 * Whether the schema file `file` lets contracts of the schema be written: by one read of it, as a save of the schema
 * would be accepted, so that no half of a linked step lands on disk. The refusals: `io` (not read), `schema_mismatch`
 * (the file holds another schema, `schemaId`), `newer_version`, and `schema_not_found` when there is no file, or when
 * the entry is gone from `project.json` (`gone`) and the file does not say whose it is (G-29). `schema_not_found`, and
 * with `gone` `schema_mismatch` too, carry `schemaLost`: the schema is to be saved first. `read`: what the file
 * said, when it was asked already, so that it is read once.
 */
async function checkSchemaFile(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  file: string,
  gone: boolean,
  read?: ProjectResult<SchemaOwner>,
): Promise<ProjectResult<void>> {
  const owner = read ?? (await ownerOfCandidate(adapter, project.dir, file, schemaId));

  if (!owner.ok) {
    return owner;
  }

  if (owner.value.kind === SCHEMA_OWNER.foreign) {
    const refusal: ProjectError = {
      code: PROJECT_ERROR.schemaMismatch,
      path: adapter.join(project.dir, file),
      schemaId: owner.value.id,
    };

    return fail(gone ? lostBy(refusal) : refusal);
  }

  if (
    owner.value.kind === SCHEMA_OWNER.absent ||
    (gone && owner.value.kind === SCHEMA_OWNER.unknown)
  ) {
    return fail(lostBy({ code: PROJECT_ERROR.schemaNotFound, path: project.dir, schemaId }));
  }

  return ok(undefined);
}

/**
 * Whether the contracts of the schema lie at `path`: a file that parses and names it. A file of a newer version that
 * names it is refused (`newer_version`, С-09).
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

  return newer !== null && namesSchema(read.value.bytes, schemaId) ? fail(newer) : ok(false);
}

/** The schema whose file is this path. */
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

/** A refusal that the loss of the schema led to: it says so (`ProjectError.schemaLost`). */
export function lostBy(error: ProjectError): ProjectError {
  return { ...error, schemaLost: true };
}
