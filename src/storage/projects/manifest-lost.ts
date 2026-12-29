import type { ProjectSchemaEntry, ProjectFile } from '../../common/types/model/schema/project-file';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import type { MissingEntryState } from '../../common/types/storage/manifest-merge';
import type { ProjectResult } from '../../common/types/storage/project';
import { MANIFEST_ENTRY_STATE } from '../../common/constants/storage/manifest-entry-state';
import { SCHEMA_OWNER } from '../../common/constants/storage/schema-owner';
import { heldBySchema, namedByOwnId, schemaFileOwner } from './contracts-sweep';
import { fail } from './result';
import { isSchemaPath } from './schema-path';

/**
 * The ids of the entries of `manifest` that are lost by `disk`, `project.json` as it lies now: it has no entry of
 * them, and their file is gone or another's (`missingEntry`). For a refusal: a write that passes is told by `merge`.
 */
export async function lostSchemas(
  adapter: StorageAdapter,
  dir: string,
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

    if (
      held(entry.file) ||
      (await missingEntry(adapter, dir, entry)) !== MANIFEST_ENTRY_STATE.back
    ) {
      lost.push(entry.id);
    }
  }

  return lost;
}

/** A refusal with what was found lost for it; `removed` when `asked`, the schema of the call, is among them. */
export function withLost<R extends ProjectResult<unknown>>(
  result: R,
  gone: readonly string[],
  asked?: string,
): R | ProjectResult<never> {
  if (result.ok || gone.length === 0) {
    return result;
  }

  const removed = asked !== undefined && gone.includes(asked);

  return fail({ ...result.error, gone, ...(removed ? { removed: true as const } : {}) });
}

/**
 * What the file of an entry that is gone from `project.json` says about it: `back` - it is written again (its own id
 * inside, or none can be told, or the file cannot be read), `gone` - there is no file, `foreign` - another's.
 */
export async function missingEntry(
  adapter: StorageAdapter,
  dir: string,
  entry: ProjectSchemaEntry,
): Promise<MissingEntryState> {
  // nothing outside schemas/ is ever read
  if (!isSchemaPath(entry.file)) {
    return MANIFEST_ENTRY_STATE.back;
  }

  const owner = await schemaFileOwner(adapter, adapter.join(dir, entry.file), entry.id);
  // a name given by the id proves nothing: the entry comes back only with its own file
  const byId = namedByOwnId(entry);

  if (!owner.ok) {
    return byId ? MANIFEST_ENTRY_STATE.gone : MANIFEST_ENTRY_STATE.back;
  }

  if (owner.value.kind === SCHEMA_OWNER.absent) {
    return MANIFEST_ENTRY_STATE.gone;
  }

  if (byId && owner.value.kind === SCHEMA_OWNER.unknown) {
    return MANIFEST_ENTRY_STATE.foreign;
  }

  return owner.value.kind === SCHEMA_OWNER.foreign
    ? MANIFEST_ENTRY_STATE.foreign
    : MANIFEST_ENTRY_STATE.back;
}
