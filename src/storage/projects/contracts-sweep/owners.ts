import type { ProjectSchemaEntry } from '../../../common/types/model/schema/project-file';
import type { StorageAdapter } from '../../../common/types/storage/adapter';
import type {
  FileOwnerKeys,
  OwnerMark,
  SchemaOwner,
} from '../../../common/types/storage/contracts-sweep';
import type { ProjectResult } from '../../../common/types/storage/project';
import type { ProjectPlace } from '../../../common/types/storage/project-place';
import { PROJECT_ERROR } from '../../../common/constants/storage/project-error';
import { SCHEMA_OWNER } from '../../../common/constants/storage/schema-owner';
import { SCHEMA_FORMAT_VERSION } from '../../../model';
import { attempt, fail, ok } from '../result';

/**
 * Whose a file is, by the keys of the top level of its JSON, whatever else it holds (a newer `formatVersion`,
 * broken `edges`, a BOM). A schema file names its owner in `id`, a contracts file in `schemaId`. Both are `''` when
 * the file does not say (not JSON, not an object; no schema has an empty id). Plain `JSON.parse`: the parsers of the
 * two formats refuse files whose owner is plain to see, and that of the contracts file is not part of the first load.
 */
export function keysOf(bytes: Uint8Array): FileOwnerKeys {
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');

  try {
    const json = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown> | null;
    const version = json?.formatVersion;

    return {
      id: text(json?.id),
      schemaId: text(json?.schemaId),
      newer: Number.isInteger(version) && (version as number) > SCHEMA_FORMAT_VERSION,
      name: Array.isArray(json?.nodes) ? text(json.name) : '',
    };
  } catch {
    return { id: '', schemaId: '', newer: false, name: '' };
  }
}

/** `keysOf` the file at `path`; `null` when it cannot be read (a file that is gone too). */
export async function ownerKeysIn(
  adapter: StorageAdapter,
  path: string,
): Promise<FileOwnerKeys | null> {
  try {
    return keysOf(await adapter.readBytes(path));
  } catch {
    return null;
  }
}

/** The key names an owner. U+FFFD stands for bytes that could not be decoded: such an id does not tell the owner. */
export const namesOwner = (key: string): boolean => key !== '' && !key.includes('\uFFFD');

/**
 * What lies at the place of the file of the schema `schemaId` in place of it, for the words of a refusal (SSD-790):
 * another schema (`id`, and the `name` its file gives), or a contracts file (both empty: nobody to name, its own
 * schema's too). `null`: the file is this schema's own or does not say whose it is.
 */
export function otherFileIn(
  bytes: Uint8Array,
  schemaId: string,
): Pick<ProjectSchemaEntry, 'id' | 'name'> | null {
  const { id, schemaId: contractsOf, name } = keysOf(bytes);

  if (namesOwner(id)) {
    return id === schemaId ? null : { id, name };
  }

  return id === '' && namesOwner(contractsOf) ? { id: '', name: '' } : null;
}

/** `SchemaOwner` of the bytes of a schema file that was read already. */
export function schemaOwnerOf(bytes: Uint8Array, schemaId: string): SchemaOwner {
  const { id, newer } = keysOf(bytes);

  if (id === schemaId) {
    return { kind: newer ? SCHEMA_OWNER.newer : SCHEMA_OWNER.own };
  }

  return namesOwner(id) ? { kind: SCHEMA_OWNER.foreign, id } : { kind: SCHEMA_OWNER.unknown };
}

/** `SchemaOwner` of the file at `path`; any failure to read it, but for a file that is not there, is the error. */
export async function schemaFileOwner(
  adapter: StorageAdapter,
  path: string,
  schemaId: string,
): Promise<ProjectResult<SchemaOwner>> {
  const read = await attempt(path, () => adapter.readBytes(path));

  if (read.ok) {
    return ok(schemaOwnerOf(read.value, schemaId));
  }

  return read.error.code === PROJECT_ERROR.notFound ? ok({ kind: SCHEMA_OWNER.absent }) : read;
}

/**
 * Best effort: removes a file written before when it still says it is of the schema `schemaId` (`id` of a schema file,
 * `schemaId` of a contracts file). `true` when that file may still lie there: it could not be read or removed. A file
 * that is gone, at the read or at the removal, does not lie there (G-53).
 */
export async function removeIfOwnedBy(
  adapter: StorageAdapter,
  path: string,
  { key, schemaId }: OwnerMark,
): Promise<boolean> {
  const read = await attempt(path, () => adapter.readBytes(path));

  if (!read.ok) {
    return read.error.code !== PROJECT_ERROR.notFound;
  }

  if (keysOf(read.value)[key] !== schemaId) {
    return false;
  }

  const removed = await attempt(path, () => adapter.remove(path));

  return !removed.ok && removed.error.code !== PROJECT_ERROR.notFound;
}

/**
 * Whether the contracts file at `path` leaves the name of its schema file to `schemaId`: none, or that of this schema.
 */
export async function contractsLeaveName(
  adapter: StorageAdapter,
  path: string,
  schemaId: string,
): Promise<boolean> {
  const read = await attempt(path, () => adapter.readBytes(path));

  if (!read.ok) {
    return read.error.code === PROJECT_ERROR.notFound;
  }

  return keysOf(read.value).schemaId === schemaId;
}

/** `schemaFileOwner` of a candidate for the file of the schema: a file of the schema in a newer format is refused. */
export async function ownerOfCandidate(
  { adapter, dir }: ProjectPlace,
  file: string,
  schemaId: string,
): Promise<ProjectResult<SchemaOwner>> {
  const path = adapter.join(dir, file);
  const owner = await schemaFileOwner(adapter, path, schemaId);

  if (owner.ok && owner.value.kind === SCHEMA_OWNER.newer) {
    return fail({ code: PROJECT_ERROR.newerVersion, path });
  }

  return owner;
}

/** Whether the contracts file of these bytes names the schema, readable as a document or not. */
export function namesSchema(contracts: Uint8Array, schemaId: string): boolean {
  return keysOf(contracts).schemaId === schemaId;
}

/**
 * Whether `text`, the contracts file just written, still lies at `path`, asked before the entry of the schema comes back
 * to `project.json` (FR-21): no file, or one with another content, is no. A file that is there and cannot be read is
 * taken for the written one: it was written a moment ago.
 */
export async function stillHolds(
  adapter: StorageAdapter,
  path: string,
  text: string,
): Promise<boolean> {
  const read = await attempt(path, () => adapter.readBytes(path));

  if (!read.ok) {
    return read.error.code !== PROJECT_ERROR.notFound;
  }

  return new TextDecoder().decode(read.value) === text;
}
