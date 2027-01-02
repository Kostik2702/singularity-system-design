import type { ProjectSchemaEntry, ProjectFile } from '@/common/types/model/schema/project-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { MissingEntryState } from '@/common/types/storage/projects/manifest-merge';
import type { ProjectError, ProjectResult } from '@/common/types/storage/projects/project';
import type { ProjectPlace } from '@/common/types/storage/projects/project-place';
import type { SchemaOwner } from '@/common/types/storage/projects/contracts/sweep';
import { MANIFEST_ENTRY_STATE } from '@/common/constants/storage/manifest-entry-state';
import { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import { heldBySchema, isNamedByOwnId, schemaFileOwner } from '@/storage/projects/contracts/sweep';
import { fail } from '@/storage/projects/result';
import { isSchemaPath } from '@/storage/projects/schema/schema-path';

/**
 * The ids of the entries of `manifest` that are lost by `disk`, `project.json` as it lies now: it has no entry of
 * them, and their file is gone or another's (`missingEntry`). For a refusal: a write that passes is told by `merge`.
 */
export async function lostSchemas(
  { adapter, dir }: ProjectPlace,
  manifest: ProjectFile,
  disk: ProjectFile,
): Promise<string[]> {
  const held = heldBySchema(disk.schemas);
  const known = new Set(disk.schemas.map((entry) => entry.id));
  const lost: string[] = [];

  for (const entry of manifest.schemas) {
    if (known.has(entry.id)) {
      continue;
    }

    let isLost = held(entry.file);

    if (!isLost) {
      const state = await missingEntry(adapter, dir, entry);

      isLost = state !== MANIFEST_ENTRY_STATE.back;
    }

    if (isLost) {
      lost.push(entry.id);
    }
  }

  return lost;
}

/** A refusal with what was found lost for it; `isRemoved` when `asked`, the schema of the call, is among them. */
export function withLost<Result extends ProjectResult<unknown>>(
  result: Result,
  gone: readonly string[],
  asked?: string,
): Result | ProjectResult<never> {
  if (result.ok || gone.length === 0) {
    return result;
  }

  const error: ProjectError = { ...result.error, gone };

  if (asked !== undefined && gone.includes(asked)) {
    error.isRemoved = true;
  }

  return fail(error);
}

/** A file of the contracts of another schema: an entry of `schemaId` would point at a sheet that does not open. */
function isOthersContracts(owner: SchemaOwner, schemaId: string): boolean {
  if (owner.kind !== SCHEMA_OWNER.unknown || owner.contractsOf === undefined) {
    return false;
  }

  return owner.contractsOf !== schemaId;
}

/**
 * What the file of an entry that is gone from `project.json` says about it: `back` - it is written again (its own id
 * inside, or none can be told, or the file cannot be read), `gone` - there is no file, `foreign` - another's sheet or
 * contracts.
 */
export async function missingEntry(
  adapter: StorageAdapter,
  dir: string,
  entry: ProjectSchemaEntry,
): Promise<MissingEntryState> {
  // Nothing outside schemas/ is ever read
  if (!isSchemaPath(entry.file)) {
    return MANIFEST_ENTRY_STATE.back;
  }

  const owner = await schemaFileOwner(adapter, adapter.join(dir, entry.file), entry.id);
  // A name given by the id proves nothing: the entry comes back only with its own file
  const isNamedById = isNamedByOwnId(entry);

  if (!owner.ok) {
    return isNamedById ? MANIFEST_ENTRY_STATE.gone : MANIFEST_ENTRY_STATE.back;
  }

  if (owner.value.kind === SCHEMA_OWNER.absent) {
    return MANIFEST_ENTRY_STATE.gone;
  }

  if (isNamedById && owner.value.kind === SCHEMA_OWNER.unknown) {
    return MANIFEST_ENTRY_STATE.foreign;
  }

  const isForeign =
    owner.value.kind === SCHEMA_OWNER.foreign || isOthersContracts(owner.value, entry.id);

  return isForeign ? MANIFEST_ENTRY_STATE.foreign : MANIFEST_ENTRY_STATE.back;
}
