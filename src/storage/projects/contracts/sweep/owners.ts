import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  CandidateFile,
  FileOwnerKeys,
  OwnerMark,
  SchemaOwner,
} from '@/common/types/storage/projects/contracts/sweep';
import type { ProjectResult } from '@/common/types/storage/projects/project';
import type { ProjectPlace } from '@/common/types/storage/projects/project-place';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import { SCHEMA_FORMAT_VERSION } from '@/model';
import { attempt, fail, ok } from '@/storage/projects/result';

/**
 * Whose a file is, by `id` (schema) or `schemaId` (contracts), `''` when it does not say. Plain
 * `JSON.parse`: the format parsers refuse files whose owner is plain to see.
 * See docs/code/storage.md
 */
export function keysOf(bytes: Uint8Array): FileOwnerKeys {
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');

  try {
    const json = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown> | null;
    const version = json?.formatVersion;

    return {
      id: text(json?.id),
      schemaId: text(json?.schemaId),
      isNewer: Number.isInteger(version) && (version as number) > SCHEMA_FORMAT_VERSION,
      name: Array.isArray(json?.nodes) ? text(json.name) : '',
    };
  } catch {
    return { id: '', schemaId: '', isNewer: false, name: '' };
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
export function canNameOwner(key: string): boolean {
  return key !== '' && !key.includes('\uFFFD');
}

/**
 * What lies in place of the file of `schemaId`, for the words of a refusal: another schema, or a
 * contracts file (both fields empty). `null`: the file is its own or does not say whose it is.
 */
export function otherFileIn(
  bytes: Uint8Array,
  schemaId: string,
): Pick<ProjectSchemaEntry, 'id' | 'name'> | null {
  const keys = keysOf(bytes);
  const { id, name } = keys;

  if (canNameOwner(id)) {
    return id === schemaId ? null : { id, name };
  }

  return contractsOwnerOf(keys) === null ? null : { id: '', name: '' };
}

/** The `schemaId` of a file that is of contracts and not of a schema (it has no `id`); `null`: no such file. */
export function contractsOwnerOf({ id, schemaId }: FileOwnerKeys): string | null {
  return id === '' && canNameOwner(schemaId) ? schemaId : null;
}

export function schemaOwnerOf(bytes: Uint8Array, schemaId: string): SchemaOwner {
  const keys = keysOf(bytes);
  const { id, isNewer } = keys;

  if (id === schemaId) {
    return { kind: isNewer ? SCHEMA_OWNER.newer : SCHEMA_OWNER.own };
  }

  if (canNameOwner(id)) {
    return { kind: SCHEMA_OWNER.foreign, id };
  }

  const contractsOf = contractsOwnerOf(keys);

  return contractsOf === null
    ? { kind: SCHEMA_OWNER.unknown }
    : { kind: SCHEMA_OWNER.unknown, contractsOf };
}

async function readOwner(
  adapter: StorageAdapter,
  path: string,
  schemaId: string,
): Promise<ProjectResult<CandidateFile>> {
  const read = await attempt(path, () => adapter.readBytes(path));

  if (read.ok) {
    return ok({ owner: schemaOwnerOf(read.value, schemaId), bytes: read.value });
  }

  return read.error.code === PROJECT_ERROR.notFound
    ? ok({ owner: { kind: SCHEMA_OWNER.absent }, bytes: null })
    : read;
}

/** `SchemaOwner` of the file at `path`; any failure to read it, but for a file that is not there, is the error. */
export async function schemaFileOwner(
  adapter: StorageAdapter,
  path: string,
  schemaId: string,
): Promise<ProjectResult<SchemaOwner>> {
  const found = await readOwner(adapter, path, schemaId);

  return found.ok ? ok(found.value.owner) : found;
}

/**
 * Best effort: removes a file written before when it still says it is of `schemaId`. `true` when
 * that file may still lie there (not read or not removed). A file that is gone does not lie there.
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

/** A candidate for the file of the schema: a file of the schema in a newer format is refused. */
export async function readCandidate(
  { adapter, dir }: ProjectPlace,
  file: string,
  schemaId: string,
): Promise<ProjectResult<CandidateFile>> {
  const path = adapter.join(dir, file);
  const found = await readOwner(adapter, path, schemaId);

  if (found.ok && found.value.owner.kind === SCHEMA_OWNER.newer) {
    return fail({ code: PROJECT_ERROR.newerVersion, path });
  }

  return found;
}

/** `readCandidate` for the owner alone. */
export async function ownerOfCandidate(
  place: ProjectPlace,
  file: string,
  schemaId: string,
): Promise<ProjectResult<SchemaOwner>> {
  const found = await readCandidate(place, file, schemaId);

  return found.ok ? ok(found.value.owner) : found;
}

/** Whether the contracts file of these bytes names the schema, readable as a document or not. */
export function hasSchemaId(contracts: Uint8Array, schemaId: string): boolean {
  return keysOf(contracts).schemaId === schemaId;
}

/**
 * Whether `text`, the contracts file just written, still lies at `path`, asked before the entry
 * comes back. A file that cannot be read is taken for the written one: it was written a moment ago.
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
