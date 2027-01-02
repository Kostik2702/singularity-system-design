import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  DeletedSchema,
  FileOwnerKeys,
  FileUnderDeletedName,
} from '@/common/types/storage/projects/contracts/sweep';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import { attempt } from '@/storage/projects/result';
import { heldBySchema } from './held-names';
import { contractsFileOf } from './names';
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
  // The id of the deleted schema tells the owner even with U+FFFD in it.
  const isKnown = (key: string): boolean => key === deletedId || canNameOwner(key);

  // Not read: it stays, and says nothing about the other file.
  if (file === null) {
    return true;
  }

  // Under the contracts name `schemaId` alone says whose the contracts are; under the name of the sheet the file must
  // have no `id` besides.
  const contractsOf = key === 'schemaId' ? file.schemaId : (contractsOwnerOf(file) ?? '');

  // Contracts of another schema stay under either name, that schema in the project or not.
  if (canNameOwner(contractsOf) && contractsOf !== deletedId) {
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

  // Does not say whose it is: the name decides, unless the other file shows that the name lies (the two moved
  // together).
  return other !== null && isLive(other);
}

/**
 * Best-effort removal of the two files of a deleted schema. The ids inside them, not the names, say
 * whose they are: the user may have swapped or renamed them by hand. A failure leaves the file.
 * See docs/code/storage.md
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
    const shouldStay = isOwnOnly
      ? file.keys?.[key] !== deletedId
      : shouldStayAfterDeletion({ keys: file.keys, key, other: other.keys }, liveIds, deletedId);

    if (shouldStay) {
      continue;
    }

    await attempt(file.path, () => adapter.remove(file.path));
  }

  // By `id`, the key of a schema file; a live one is left by either rule above
  const inside = schema.keys?.id;

  return inside !== undefined && liveIds.has(inside) ? inside : undefined;
}
