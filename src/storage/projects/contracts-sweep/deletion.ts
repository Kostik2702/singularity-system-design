import type { ProjectSchemaEntry } from '../../../common/types/model/schema/project-file';
import type { StorageAdapter } from '../../../common/types/storage/adapter';
import type {
  DeletedSchema,
  FileOwnerKeys,
  FileUnderDeletedName,
} from '../../../common/types/storage/contracts-sweep';
import type { ProjectInStorage } from '../../../common/types/storage/project-place';
import { attempt } from '../result';
import { heldBySchema } from './held-names';
import { contractsFileOf } from './names';
import { namesOwner, ownerKeysIn } from './owners';

/**
 * What the file system says about a file, asked after the keys have had their say: whether `path` is the same file
 * (one `fileId`) as the schema file or the contracts file of one of `schemas`. The keys of `pathKey` fold names less
 * than APFS does (`ᾷ` U+1FB7 and `Α` U+0342 U+0345 are one file there), so a file the keys call dead can be a live one.
 * Without `fileId` in the adapter, or with no id for the path (null: not there, no such id on this platform, a failed
 * check), the answer is no and the keys stand. The ids of the live entries are taken at the first path that has an id,
 * once for the lifetime of the returned function, so a pass with nothing to remove asks nothing.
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

/**
 * Whether `file`, one of the two files under the name of a deleted schema, stays; `key` is the one that names its owner,
 * `other` is the second file, `liveIds` are the ids of the schemas still in the project, `deletedId` that of the deleted
 * one. `null` is a file that was not read: its path is held by a live schema, or the read failed. The first rule that
 * fits decides.
 */
function staysAfterDeletion(
  { keys: file, key, other }: FileUnderDeletedName,
  liveIds: ReadonlySet<string>,
  deletedId: string,
): boolean {
  const isLive = (keys: FileOwnerKeys): boolean =>
    liveIds.has(keys.id) || liveIds.has(keys.schemaId);
  // The id of the deleted schema tells the owner even with U+FFFD in it.
  const isKnown = (key: string): boolean => key === deletedId || namesOwner(key);

  // Not read: it stays, and says nothing about the other file.
  if (file === null) {
    return true;
  }

  // Contracts of another schema, in the project or not: their `schemaId` alone says so.
  if (key === 'schemaId' && namesOwner(file.schemaId) && file.schemaId !== deletedId) {
    return true;
  }

  // Of a live schema, by either key, whatever the second key says.
  if (isLive(file)) {
    return true;
  }

  // Of a known owner that is not live: the deleted schema, or one that is not in the project.
  if (isKnown(file.id) || isKnown(file.schemaId)) {
    return false;
  }

  // Does not say whose it is: the name decides, unless the other file shows that the name lies (the two moved together).
  return other !== null && isLive(other);
}

/**
 * Best-effort removal of the schema file and the contracts file of a schema that was just deleted; `remaining` is
 * the project without it, `deletedId` its id. A path held by a schema still in the project (its file or its contracts
 * file), or one the file system takes for such a file (`sameFileAsLive`), is neither read nor removed. Both files are
 * read before the first removal, and the ids inside them, not the name, say whose they are (`staysAfterDeletion`): the
 * user may have swapped or renamed the files by hand, or the contracts are of a schema of another branch. A failure
 * leaves the file. With `isOwnOnly` (the entry was gone
 * from `project.json` before this deletion, or the name is from the id) only a file with the deleted id inside goes: `id` of the schema file,
 * `schemaId` of the contracts file. The value: the id of the schema of `remaining` whose schema file lies under the
 * name of the deleted one and was left there, if it was read and is one.
 */
export async function removeFilesOfDeleted(
  { adapter, project: remaining }: ProjectInStorage,
  { file: schemaFile, schemaId: deletedId, isOwnOnly }: DeletedSchema,
): Promise<string | undefined> {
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

  for (const [file, other, key] of [
    [schema, contracts, 'id'],
    [contracts, schema, 'schemaId'],
  ] as const) {
    const stays = isOwnOnly
      ? file.keys?.[key] !== deletedId
      : staysAfterDeletion({ keys: file.keys, key, other: other.keys }, liveIds, deletedId);

    if (stays) {
      continue;
    }

    await attempt(file.path, () => adapter.remove(file.path));
  }

  // by `id`, the key of a schema file; a live one is left by either rule above
  const inside = schema.keys?.id;

  return inside !== undefined && liveIds.has(inside) ? inside : undefined;
}
