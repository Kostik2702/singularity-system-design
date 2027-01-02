import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  DeletedSchema,
  FileOwnerKeys,
  FileUnderDeletedName,
  KeptSheet,
  OwnerKey,
  ReadUnderDeletedName,
} from '@/common/types/storage/projects/contracts/sweep';
import type {
  DeleteSchemaOptions,
  KeptFile,
  Project,
  ProjectResult,
  ProjectSuccess,
} from '@/common/types/storage/projects/project';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import { timestamp, touched, writeChangedManifest } from '@/storage/projects/manifest/manifest';
import { attempt } from '@/storage/projects/result';
import { locate } from '@/storage/projects/schema/schema-path';
import { heldBySchema, isNamedByOwnId } from './held-names';
import { contractsFileOf, nameToRestore, ownerTitle } from './names';
import { canNameOwner, contractsOwnerOf, ownerKeysIn } from './owners';

/**
 * The keys of `pathKey` fold names less than APFS does, so a file they call dead can be a live one:
 * the file system is asked by `fileId`. With no id the keys stand. See docs/code/storage.md
 */
function sameFileAsLive(
  adapter: StorageAdapter,
  dir: string,
  schemas: readonly Pick<ProjectSchemaEntry, 'file'>[],
): (path: string) => Promise<boolean> {
  const fileId = adapter.fileId?.bind(adapter);

  if (fileId === undefined) {
    return () => Promise.resolve(false);
  }

  const idOf = async (path: string): Promise<string | null> => {
    try {
      return await fileId(path);
    } catch {
      return null;
    }
  };

  const collectLive = async (): Promise<Set<string>> => {
    const ids = new Set<string>();

    for (const entry of schemas) {
      for (const file of [entry.file, contractsFileOf(entry.file)]) {
        const id = await idOf(adapter.join(dir, file));

        if (id !== null) {
          ids.add(id);
        }
      }
    }

    return ids;
  };

  let live: Promise<Set<string>> | undefined;

  return async (path) => {
    const id = await idOf(path);

    if (id === null) {
      return false;
    }

    live ??= collectLive();

    return (await live).has(id);
  };
}

/** The id of the deleted schema tells the owner even with U+FFFD in it. */
function isReadOwner(key: string, deletedId: string): boolean {
  return key === deletedId || canNameOwner(key);
}

/** A sheet of another schema. Under the contracts name `id` is asked only when `schemaId` is not read. */
function isAnotherSheet(file: FileOwnerKeys, key: OwnerKey, deletedId: string): boolean {
  if (key === 'schemaId' && isReadOwner(file.schemaId, deletedId)) {
    return false;
  }

  return file.id !== deletedId && canNameOwner(file.id);
}

/** Contracts of a schema other than the deleted one: they stay under either name, that schema in the project or not. */
function isAnotherContracts(file: FileOwnerKeys, key: OwnerKey, deletedId: string): boolean {
  // Under the contracts name `schemaId` alone says whose the contracts are; under the name of the sheet the file must
  // have no `id` besides.
  const owner = key === 'schemaId' ? file.schemaId : (contractsOwnerOf(file) ?? '');

  return canNameOwner(owner) && owner !== deletedId;
}

/**
 * Whether `file`, one of the two under the name of a deleted schema, stays; the first rule that
 * fits wins. `key` names its owner, `other` is the second file, `null` a file not read (held, or
 * failed).
 */
function shouldStayAfterDeletion(
  { keys: file, key, other }: FileUnderDeletedName,
  liveIds: ReadonlySet<string>,
  deletedId: string,
): boolean {
  const isLive = (keys: FileOwnerKeys): boolean =>
    liveIds.has(keys.id) || liveIds.has(keys.schemaId);

  // Not read: it stays, and says nothing about the other file.
  if (file === null) {
    return true;
  }

  if (isAnotherContracts(file, key, deletedId)) {
    return true;
  }

  // Of a live schema, by either key, whatever the second key says. A sheet of another one stays in the project or not.
  if (isLive(file) || isAnotherSheet(file, key, deletedId)) {
    return true;
  }

  // Names an owner, and no rule above keeps it: the file is of the deleted schema.
  if (isReadOwner(file.id, deletedId) || isReadOwner(file.schemaId, deletedId)) {
    return false;
  }

  // Does not say whose it is: the name decides, unless the other file shows that the name lies (the two moved
  // together).
  return other !== null && isLive(other);
}

function keptSheetIn(
  { path, keys }: ReadUnderDeletedName,
  key: OwnerKey,
  deletedId: string,
): KeptSheet | undefined {
  if (keys === null || !isAnotherSheet(keys, key, deletedId)) {
    return undefined;
  }

  return { path, id: keys.id, name: keys.name.trim(), isUnderSheetName: key === 'id' };
}

/**
 * Best-effort removal of the two files of a deleted schema. The ids inside them, not the names, say
 * whose they are: the user may have swapped or renamed them by hand. A failure leaves the file.
 * Gives the sheet of another schema that was left, the one under the name of the sheet first. See docs/code/storage.md
 */
async function removeFilesOfDeleted(
  { adapter, project: remaining }: ProjectInStorage,
  { file: schemaFile, schemaId: deletedId, isOwnOnly }: DeletedSchema,
): Promise<KeptSheet | undefined> {
  const { schemas } = remaining.manifest;
  const held = heldBySchema(schemas);
  const sameFile = sameFileAsLive(adapter, remaining.dir, schemas);
  const read = async (file: string) => {
    const path = adapter.join(remaining.dir, file);
    let isSkipped = held(file);

    if (!isSkipped) {
      isSkipped = await sameFile(path);
    }

    return { path, keys: isSkipped ? null : await ownerKeysIn(adapter, path) };
  };

  const schema = await read(schemaFile);
  const contracts = await read(contractsFileOf(schemaFile));
  const liveIds = new Set(schemas.map((entry) => entry.id));
  let kept: KeptSheet | undefined;

  for (const [file, other, key] of [
    [schema, contracts, 'id'],
    [contracts, schema, 'schemaId'],
  ] as const) {
    const shouldStay = isOwnOnly
      ? file.keys?.[key] !== deletedId
      : shouldStayAfterDeletion({ keys: file.keys, key, other: other.keys }, liveIds, deletedId);

    kept ??= keptSheetIn(file, key, deletedId);

    if (shouldStay) {
      continue;
    }

    await attempt(file.path, () => adapter.remove(file.path));
  }

  return kept;
}

/**
 * What is said of the kept sheet. `project.json` says what is in the project: a schema of `gone` is in memory only.
 * `file` is that of the deleted entry.
 */
function keptFileOf(
  { path, id, name, isUnderSheetName }: KeptSheet,
  { value, gone = [] }: ProjectSuccess<Project>,
  file: string,
): KeptFile | undefined {
  const owner = value.manifest.schemas.find((candidate) => candidate.id === id);

  if (owner === undefined || gone.includes(id)) {
    return { ownerId: id, owner: name, path };
  }

  // Of a schema of the project under the contracts name: nothing is said
  if (!isUnderSheetName) {
    return undefined;
  }

  return {
    ownerId: id,
    // The name the list shows from now on: the deletion has read `project.json` anew
    owner: ownerTitle(owner),
    path,
    file: nameToRestore(owner.file, file),
  };
}

/** `deleteSchema` inside its place in the write queue. */
export async function deleteInPlace(
  { adapter, project }: ProjectInStorage,
  schemaId: string,
  options?: DeleteSchemaOptions,
): Promise<ProjectResult<Project>> {
  const located = locate(adapter, project, schemaId);

  if (!located.ok) {
    return located;
  }

  const { index, entry } = located.value;

  const schemas = project.manifest.schemas.filter((_, i) => i !== index);
  let { file } = entry;
  // Another writer deleted it first: what lies under its names by now may be all there is of another schema
  let isGone = false;
  const saved = await writeChangedManifest(
    { adapter, dir: project.dir },
    touched(project, { schemas }, timestamp(options)),
    {
      removedId: schemaId,
      // The files to remove are those `project.json` names now
      onRemoved: (now) => {
        if (now === null) {
          isGone = true;
        } else {
          file = now;
        }
      },
    },
  );

  if (!saved.ok) {
    return saved;
  }

  const isOwnOnly = isGone || isNamedByOwnId({ id: schemaId, file });
  const sheet = await removeFilesOfDeleted(
    { adapter, project: saved.value },
    { file, schemaId, isOwnOnly },
  );
  const kept = sheet && keptFileOf(sheet, saved, file);

  if (kept !== undefined) {
    options?.onKept?.(kept);
  }

  return saved;
}
