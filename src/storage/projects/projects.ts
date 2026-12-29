import type { SchemaFile } from '../../common/types/model/schema/schema';
import type { StorageAdapter, StorageEntry } from '../../common/types/storage/adapter';
import type { MovedFileRefusal } from '../../common/types/storage/manifest';
import type {
  ClockOptions,
  Project,
  ProjectError,
  ProjectListing,
  ProjectOpenResult,
  ProjectResult,
  FileReadResult,
  CreatedSchema,
  DeleteSchemaOptions,
  SaveSchemaOptions,
} from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { STORAGE_ENTRY_KIND } from '../../common/constants/storage/storage-entry-kind';
import { SCHEMA_OWNER } from '../../common/constants/storage/schema-owner';
import { ID_PREFIX, PROJECT_FORMAT_VERSION, emptySchema, newId } from '../../model';
import { parseSchemaFile, serializeSchema } from '../serialization';
import {
  freeFileFor,
  freeSchemaStem,
  heldBySchema,
  nameToRestore,
  namedByOwnId,
  otherFileIn,
  ownerOfCandidate,
  ownerTitle,
  removeFilesOfDeleted,
  removeIfOwnedBy,
  schemaFileOwner,
  schemaOwnerOf,
} from './contracts-sweep';
import { removeLeftoverTempFiles } from './leftovers';
import {
  lostSchemas,
  manifestPath,
  readManifestOnDisk,
  readProject,
  repeatIfMoved,
  timestamp,
  touched,
  withLost,
  writeManifest,
} from './manifest';
import { cleanName, lowerNames, slugify, uniqueName } from './naming';
import { attempt, fail, fromFormat, invalidName, ok, readParsed } from './result';
import { SCHEMAS_DIR, isSchemaPath, locate } from './schema-path';
import { enqueueWrite, writesInProgress } from './write-queue';

const SCHEMA_EXTENSION = '.json';
const NEW_SCHEMA_KIND = 'architecture';

/**
 * Reads `<dir>/project.json`, then clears leftover temporary files from `<dir>` and `<dir>/schemas`. No contracts file
 * is touched: one of a schema that is not in `project.json` may be of another branch of the project (SSD-804).
 *
 * Storage contract: the read waits for every write of this project that is queued, or told of by `trackProjectWrite`
 * (the whole final save of a screen that has closed), when this call is made, so it never returns what such a write
 * is about to replace. The read does not wait for a write that comes later. The cleanup of the temporary files goes
 * through the write queue of the project: it waits for the writes queued by then, also for those that came after
 * the call, and never runs together with one. Accepted risk: a write that does not use this queue (an export into
 * the project folder) or comes from another computer (a shared or synchronised folder) may lose its temporary file
 * and then fails with an error. Other projects are not waited for.
 */
export async function openProject(
  adapter: StorageAdapter,
  dir: string,
): Promise<ProjectOpenResult> {
  await writesInProgress(adapter, dir);
  const opened = await readProject(adapter, dir);

  if (opened.ok) {
    // in the write queue: no write of this project has a temporary file while the leftovers are removed
    await enqueueWrite(adapter, dir, async () => {
      await removeLeftoverTempFiles(adapter, dir);
      await removeLeftoverTempFiles(adapter, adapter.join(dir, SCHEMAS_DIR));
    });
  }

  return opened;
}

/**
 * One entry per folder of `root` that has a `project.json`; files and folders without one are skipped.
 * A project that cannot be read is an entry with `error`, the rest are unaffected. A missing `root` is the
 * first-run state and gives `[]`; any other failure to list `root` is an error.
 *
 * Order: projects by `manifest.updatedAt`, newest first (equal or unparsable dates by folder name); entries
 * with an `error` come last, by folder name.
 */
export async function listProjects(
  adapter: StorageAdapter,
  root: string,
): Promise<ProjectResult<ProjectListing[]>> {
  const listed = await attempt(root, () => adapter.list(root));

  if (!listed.ok) {
    return listed.error.code === PROJECT_ERROR.notFound ? ok([]) : listed;
  }

  const entries: ProjectListing[] = [];

  for (const entry of listed.value) {
    if (entry.kind !== STORAGE_ENTRY_KIND.dir) {
      continue;
    }

    const dir = adapter.join(root, entry.name);
    const manifest = manifestPath(adapter, dir);
    const found = await attempt(manifest, () => adapter.exists(manifest));

    if (!found.ok) {
      entries.push({ dir, error: found.error });
      continue;
    }

    if (!found.value) {
      continue;
    }

    const opened = await readProject(adapter, dir);

    entries.push(opened.ok ? opened.value : { dir, error: opened.error });
  }

  return ok(entries.sort(compareListings));
}

const byFolderName = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
};

function updatedAtMs(listing: Project): number {
  const ms = Date.parse(listing.manifest.updatedAt);

  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

function compareListings(a: ProjectListing, b: ProjectListing): number {
  const aBroken = 'error' in a;
  const bBroken = 'error' in b;

  if (aBroken || bBroken) {
    if (aBroken === bBroken) {
      return byFolderName(a.dir, b.dir);
    }

    return aBroken ? 1 : -1;
  }

  const aMs = updatedAtMs(a);
  const bMs = updatedAtMs(b);

  if (aMs === bMs) {
    return byFolderName(a.dir, b.dir);
  }

  return aMs < bMs ? 1 : -1;
}

/** Creates `root` if missing, then a folder named after `name` (see `slugify`) holding `project.json` and `schemas/`. */
export async function createProject(
  adapter: StorageAdapter,
  root: string,
  name: string,
  options?: ClockOptions,
): Promise<ProjectResult<Project>> {
  const title = cleanName(name);

  if (title === null) {
    return fail(invalidName(root));
  }

  const siblings = await attempt(root, async () => {
    await adapter.mkdir(root);

    return adapter.list(root);
  });

  if (!siblings.ok) {
    return siblings;
  }

  const dir = adapter.join(
    root,
    uniqueName(slugify(title, 'project'), '', lowerNames(siblings.value)),
  );
  // Only a folder this call brings into being may be removed on failure, so ask before mkdir (which is a no-op on an existing one).
  const absent = await attempt(dir, async () => !(await adapter.exists(dir)));

  if (!absent.ok) {
    return absent;
  }

  const made = await attempt(dir, async () => {
    await adapter.mkdir(adapter.join(dir, SCHEMAS_DIR));
  });

  if (!made.ok) {
    if (absent.value) {
      await removeCreatedDir(adapter, dir);
    }

    return made;
  }

  const now = timestamp(options);
  // project.json goes last: until it exists the folder is not a project and `listProjects` skips it.
  const written = await writeManifest(adapter, dir, {
    formatVersion: PROJECT_FORMAT_VERSION,
    id: newId(ID_PREFIX.project),
    name: title,
    createdAt: now,
    updatedAt: now,
    schemas: [],
  });
  // refused for a `project.json` that was found there: the folder is another writer's, nothing of it is removed
  const found: string[] = [PROJECT_ERROR.projectMismatch, PROJECT_ERROR.manifestUnreadable];

  if (!written.ok && absent.value && !found.includes(written.error.code)) {
    await removeCreatedDir(adapter, dir);
  }

  return written;
}

/**
 * Cleanup after a failed `createProject`: `schemas/`, then the folder, each only if empty (`removeEmptyDir` is
 * atomic and refuses with `not_empty`), never the recursive `remove`: a `project.json` or a file that another
 * process wrote in the meantime keeps the folder. `schemas/` may be missing (a failed mkdir). Best effort: errors
 * are swallowed, so the caller's own error stays the one returned.
 */
async function removeCreatedDir(adapter: StorageAdapter, dir: string): Promise<void> {
  for (const path of [adapter.join(dir, SCHEMAS_DIR), dir]) {
    try {
      await adapter.removeEmptyDir(path);
    } catch {
      // The folder stays; a folder without project.json is skipped by `listProjects`.
    }
  }
}

/**
 * A `corrupt` refusal of the file of the schema `schemaId`, with what `content`, the very content refused, says about
 * whose it is (SSD-790). The project has a schema that `memory` or `disk`, `project.json` as it lies now, has.
 */
function withHolder(
  error: ProjectError,
  content: Uint8Array,
  schemaId: string,
  memory: Project,
  disk: Project['manifest'] | null,
): ProjectError {
  const other = error.code === PROJECT_ERROR.corrupt ? otherFileIn(content, schemaId) : null;

  if (other === null) {
    return error;
  }

  const entry = [...memory.manifest.schemas, ...(disk?.schemas ?? [])].find(
    (e) => e.id === other.id,
  );
  const holds = entry
    ? { name: ownerTitle(entry), listed: true }
    : { name: other.name.trim(), listed: false };

  return { ...error, holds };
}

/**
 * Reads and checks a schema file.
 *
 * Storage contract: the read waits for every write of this project that was started before this call (see
 * `openProject`), so a session that opens right after another one closed sees what the closing one wrote.
 * A write started later is not waited for. Other projects are not waited for.
 */
export async function loadSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
): Promise<FileReadResult<SchemaFile>> {
  // taken before the first await: a write queued after this call is not this read's business
  const pending = writesInProgress(adapter, project.dir);
  const located = locate(adapter, project, schemaId);

  if (!located.ok) {
    return located;
  }

  await pending;
  let content: string | undefined;
  const read = await readParsed(adapter, located.value.path, (text) => {
    content = text;

    return parseSchemaFile(text);
  });
  // A save finds the entry by the id inside the file; a mismatch would make it overwrite another schema's file.
  const result =
    read.ok && read.value.id !== schemaId
      ? fail({ code: PROJECT_ERROR.corrupt, path: located.value.path })
      : read;

  if (result.ok) {
    return result;
  }

  // a file of another project is not one to repair or delete: that the folder holds it is told instead (SSD-799)
  const disk = await readManifestOnDisk(adapter, project.dir, project.manifest.id);

  if (!disk.ok && disk.error.code === PROJECT_ERROR.projectMismatch) {
    return disk;
  }

  const manifest = disk.ok ? disk.value : null;
  const told =
    content === undefined
      ? result
      : fail(
          withHolder(result.error, new TextEncoder().encode(content), schemaId, project, manifest),
        );

  if (manifest === null) {
    return told;
  }

  // one that was removed from the project is told as that, with every other that is lost (SSD-835)
  const gone = await lostSchemas(adapter, project.dir, project.manifest, manifest);

  return withLost(told, gone, schemaId);
}

/**
 * An operation on the file of the schema `schemaId`, in the write queue of the project, run once more when the file
 * `project.json` names for it changes under it, or the entry goes with that file (`repeatIfMoved`).
 */
const onSchemaFile = (
  adapter: StorageAdapter,
  dir: string,
  schemaId: string,
  run: (moved: MovedFileRefusal) => Promise<ProjectResult<Project>>,
): Promise<ProjectResult<Project>> =>
  enqueueWrite(adapter, dir, async () => {
    const done = (result: ProjectResult<Project>) => (result.ok ? result.value : null);

    return (await repeatIfMoved(adapter, dir, 'id', schemaId, run, done)).result;
  });

/** Writes the text of a schema into `path`. */
const writeSchema = (
  adapter: StorageAdapter,
  path: string,
  schema: SchemaFile,
): Promise<ProjectResult<void>> =>
  attempt(path, () => adapter.writeText(path, serializeSchema(schema)));

/**
 * Adds an empty schema (kind `architecture`) at the end of the project's list. The schema file is written
 * first and `project.json` second, so a failure in between leaves an unreferenced file, never a dangling entry.
 * A `project.json` that cannot be read is refused before the first write (`manifest_unreadable`): nothing is created.
 * The name of the file is none that the project in memory or the one on disk gives to a schema. When `project.json`
 * has given it away by the time of its own write, the file moves to the next free name.
 */
export function createSchema(
  adapter: StorageAdapter,
  project: Project,
  name: string,
  options?: ClockOptions,
): Promise<ProjectResult<CreatedSchema>> {
  return enqueueWrite(adapter, project.dir, async () => {
    const title = cleanName(name);

    if (title === null) {
      return fail(invalidName(project.dir));
    }

    // Without project.json the folder was deleted or renamed; the mkdir below would bring a ghost project back.
    const manifest = manifestPath(adapter, project.dir);
    const present = await attempt(manifest, () => adapter.exists(manifest));

    if (!present.ok) {
      return present;
    }

    if (!present.value) {
      return fail({ code: PROJECT_ERROR.notFound, path: manifest });
    }

    // an unreadable project.json is refused before anything is created: no schemas/ folder, no orphan schema file
    const readable = await readManifestOnDisk(adapter, project.dir, project.manifest.id);

    if (!readable.ok) {
      return readable;
    }

    const schemasDir = adapter.join(project.dir, SCHEMAS_DIR);
    const onDisk = await attempt(schemasDir, async () => {
      await adapter.mkdir(schemasDir);

      return adapter.list(schemasDir);
    });

    if (!onDisk.ok) {
      return onDisk;
    }

    // a new schema takes no name whose contracts file is held by another schema or lies on disk (3.2.2), and none
    // that an entry of another window holds, whether its file is there or not
    const base = slugify(title, 'schema');
    const freeFile = (
      names: readonly Pick<StorageEntry, 'name'>[],
      disk: Project['manifest'] | null,
    ) => {
      const schemas = [...project.manifest.schemas, ...(disk?.schemas ?? [])];

      return `${SCHEMAS_DIR}/${freeSchemaStem(base, names, schemas)}${SCHEMA_EXTENSION}`;
    };

    const file = freeFile(onDisk.value, readable.value);

    const usedIds = new Set(project.manifest.schemas.map((entry) => entry.id));
    let id = newId(ID_PREFIX.schema);

    while (usedIds.has(id)) {
      id = newId(ID_PREFIX.schema);
    }

    const schema = emptySchema({ id, name: title, kind: NEW_SCHEMA_KIND });

    const filePath = adapter.join(project.dir, file);
    const written = await writeSchema(adapter, filePath, schema);

    if (!written.ok) {
      return written;
    }

    const now = timestamp(options);
    const next = touched(
      project,
      { schemas: [...project.manifest.schemas, { id, file, name: title, updatedAt: now }] },
      now,
    );
    const saved = await writeManifest(adapter, project.dir, next, undefined, {
      own: { id },
      onTaken: async (disk) => {
        const now = await attempt(schemasDir, () => adapter.list(schemasDir));

        if (!now.ok) {
          return now;
        }

        const other = freeFile(now.value, disk);
        const moved = await writeSchema(adapter, adapter.join(project.dir, other), schema);

        if (!moved.ok) {
          return moved;
        }

        await removeIfOwnedBy(adapter, filePath, 'id', id);

        return ok(other);
      },
    });

    if (!saved.ok) {
      return saved;
    }

    // the new schema is not one that came back
    const restored = saved.restored?.filter((other) => other !== id);

    return {
      ...ok({ project: saved.value, schema }),
      ...(restored?.length ? { restored } : {}),
      ...(saved.gone ? { gone: saved.gone } : {}),
    };
  });
}

/**
 * Changes the name in the schema file and in `project.json`; the file name stays. Same write order as `createSchema`.
 * The file is the one `project.json` names now. A schema whose entry is gone from it is renamed, and its entry comes
 * back, only when its file is still its own and no other schema holds the path (`schema_not_found` otherwise); that
 * file is read once more, after the lost ones, and judged by that read alone (SSD-944).
 * A file that holds another schema is not written (`schema_mismatch`), after the errors of the file itself and of
 * `project.json`.
 * A `project.json` that cannot be read is refused before the first write (`manifest_unreadable`): nothing is written.
 * A missing one is not refused: the write brings it back. When the `project.json` write fails (the file may also break
 * after that check), the schema file is put back to the exact bytes it had before (best effort) and the original
 * `project.json` error is returned, so the two names still agree; if the rollback fails too, the original error is
 * still the one returned. The bytes go back only into a file that holds the id of this schema at that moment, in a
 * format this build writes: one of another, of a newer format, one that does not say, cannot be read or is gone stays
 * as it is (FR-21). When the path is given to another schema between the two reads of `project.json`, the file is
 * removed if it still is of this schema and left alone otherwise. When the second read names another file for this
 * schema than the one written, or has lost the entry the first read had together with its file, the rename is repeated
 * from the start, after the same rollback (FR-19).
 */
export function renameSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  name: string,
  options?: ClockOptions,
): Promise<ProjectResult<Project>> {
  const rename = async (moved: MovedFileRefusal): Promise<ProjectResult<Project>> => {
    const title = cleanName(name);

    if (title === null) {
      return fail(invalidName(project.dir));
    }

    const located = locate(adapter, project, schemaId);

    if (!located.ok) {
      return located;
    }

    const { index } = located.value;
    const gone = (): ProjectResult<never> =>
      fail({ code: PROJECT_ERROR.schemaNotFound, path: project.dir, schemaId });

    let { path } = located.value;
    let file = project.manifest.schemas[index]!.file;
    // The raw bytes, not a re-serialisation: the rollback must restore the file byte for byte.
    let read = await attempt(path, () => adapter.readBytes(path));
    const readable = await readManifestOnDisk(adapter, project.dir, project.manifest.id);

    // another project in the folder is told before anything its schema files could say
    if (!readable.ok && readable.error.code === PROJECT_ERROR.projectMismatch) {
      return readable;
    }

    const disk = readable.ok ? readable.value : null;
    const entry = disk?.schemas.find((e) => e.id === schemaId);
    // a refusal for a schema that was removed from the project says so (SSD-835)
    const lost =
      disk !== null && entry === undefined
        ? await lostSchemas(adapter, project.dir, project.manifest, disk)
        : [];
    const told = <R extends ProjectResult<unknown>>(result: R) => withLost(result, lost, schemaId);

    if (entry !== undefined && entry.file !== file) {
      file = entry.file;
      path = adapter.join(project.dir, file);

      if (!isSchemaPath(file)) {
        return fail({ code: PROJECT_ERROR.unsafePath, path, schemaId });
      }

      read = await attempt(path, () => adapter.readBytes(path));
    } else if (disk !== null && entry === undefined) {
      // the entry is gone: the file is judged by what it holds after the lost ones were read (SSD-944)
      read = await attempt(path, () => adapter.readBytes(path));
      // gone or another's by now, though `lostSchemas` saw it in place: lost all the same
      const away = read.ok
        ? schemaOwnerOf(read.value, schemaId).kind === SCHEMA_OWNER.foreign
        : read.error.code === PROJECT_ERROR.notFound;

      if (away && !lost.includes(schemaId)) {
        lost.push(schemaId);
      }
    }

    if (!read.ok) {
      return told(read);
    }

    const before = read.value;
    // decoded the way `readText` does it (a leading BOM dropped, bad sequences replaced)
    const parsed = parseSchemaFile(new TextDecoder().decode(before));

    if (disk !== null && entry === undefined) {
      const held = heldBySchema(disk.schemas);
      const another = parsed.ok
        ? parsed.data.id !== schemaId
        : schemaOwnerOf(before, schemaId).kind === SCHEMA_OWNER.foreign;

      if (another || held(file)) {
        return told(gone());
      }
    }

    // the errors of the schema file come before those of project.json
    if (!parsed.ok) {
      return told(fail(withHolder(fromFormat(parsed, path), before, schemaId, project, disk)));
    }

    if (!readable.ok) {
      return readable;
    }

    // the name of this schema never goes into the file of another; asked of the bytes read above
    const owner = parsed.data.id === schemaId ? null : schemaOwnerOf(before, schemaId);

    if (owner?.kind === SCHEMA_OWNER.foreign) {
      return fail({ code: PROJECT_ERROR.schemaMismatch, path, schemaId: owner.id });
    }

    const written = await writeSchema(adapter, path, { ...parsed.data, name: title });

    if (!written.ok) {
      return written;
    }

    const now = timestamp(options);
    const schemas = project.manifest.schemas.map((e, i) =>
      i === index ? { ...e, file, name: title, updatedAt: now } : e,
    );
    let taken = false;
    const next = touched(project, { schemas }, now);
    const saved = await writeManifest(adapter, project.dir, next, undefined, {
      own: {
        id: schemaId,
        sets: ['name', 'updatedAt'],
        fileAlone: true,
        moved,
        seen: entry !== undefined,
      },
      onTaken: async () => {
        taken = true;
        await removeIfOwnedBy(adapter, path, 'id', schemaId);

        return withLost(gone(), [schemaId], schemaId);
      },
    });

    // a file whose path was given away is not put back: it would replace the schema that has it now; nor is one
    // in a folder that holds another project by now
    if (!saved.ok && !taken && saved.error.code !== PROJECT_ERROR.projectMismatch) {
      // the file may have changed hands since it was written: only one that still is this one's (FR-21)
      const owner = await schemaFileOwner(adapter, path, schemaId);

      if (owner.ok && owner.value.kind === SCHEMA_OWNER.own) {
        await attempt(path, () => adapter.writeBytes(path, before));
      }
    }

    return saved;
  };

  return onSchemaFile(adapter, project.dir, schemaId, rename);
}

/**
 * Drops the schema from `project.json`, then deletes its file and its contracts file. `project.json` goes first: a file
 * left behind (the removals are best effort and independent) is harmless, an entry without a file is not. Whose the two
 * files are is said by the ids inside them, not by the name: a file of a schema that stays is not removed, nor are
 * contracts whose `schemaId` names another schema, nor a file that cannot be read (`removeFilesOfDeleted`). A file
 * left behind stays in the folder for good. When `project.json` has lost the entry already, or the file is named by
 * the id of the schema (`namedByOwnId`), only a file that says it is of this schema goes. `onKept`: the file of the
 * deleted schema was left because it holds another schema, one that `project.json` keeps under another file.
 */
export function deleteSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  options?: DeleteSchemaOptions,
): Promise<ProjectResult<Project>> {
  return enqueueWrite(adapter, project.dir, async () => {
    const located = locate(adapter, project, schemaId);

    if (!located.ok) {
      return located;
    }

    const { index } = located.value;

    const schemas = project.manifest.schemas.filter((_, i) => i !== index);
    let file = project.manifest.schemas[index]!.file;
    // another writer deleted it first: what lies under its names by now may be all there is of another schema
    let gone = false;
    const saved = await writeManifest(
      adapter,
      project.dir,
      touched(project, { schemas }, timestamp(options)),
      schemaId,
      {
        // the files to remove are those `project.json` names now
        onRemoved: (now) => {
          if (now === null) {
            gone = true;
          } else {
            file = now;
          }
        },
      },
    );

    if (!saved.ok) {
      return saved;
    }

    const ownOnly = gone || namedByOwnId({ id: schemaId, file });
    const inside = await removeFilesOfDeleted(adapter, saved.value, file, schemaId, ownOnly);
    // one that stays in memory only has no record to give a name back to
    const owner = saved.gone?.includes(inside ?? '')
      ? undefined
      : saved.value.manifest.schemas.find((e) => e.id === inside);

    if (owner !== undefined) {
      options?.onKept?.({
        ownerId: owner.id,
        // the name the list shows from now on: the deletion has read `project.json` anew (G-18)
        owner: ownerTitle(owner),
        path: adapter.join(project.dir, file),
        file: nameToRestore(owner.file, file),
      });
    }

    return saved;
  });
}

/**
 * Writes the schema into its file, then sets `updatedAt` (the project's and this schema's entry's) and the schema's
 * name (taken from `schema.name`) in `project.json`. The schema must already be in the project. If the `project.json` write fails, the error is
 * returned and nothing is rolled back: the schema file already holds the new data (the user's data wins), while
 * `project.json` keeps the previous name and `updatedAt`. The schema file is the source of truth for the name;
 * the next successful save brings `project.json` back in line. A `project.json` that cannot be read (`corrupt`, `io`)
 * is that case: it is not overwritten, the schema file is written and the error is `manifest_unreadable`. A
 * `project.json` of a newer format (`newer_version`) is refused before the schema file: nothing is written.
 *
 * Every error that comes after this save wrote a file of the schema, in the first run or in the repeat, carries
 * `schemaWritten`: the disk may hold what was given. It is absent when nothing was written. Which path is named by the
 * end does not matter for it: a mark too many costs one more write, while a mark too few leaves an undone edit on the
 * disk under "saved". When `project.json` names another file than the one written, or has lost the entry with that
 * file, the error carries `schemaMoved` too: what was written is not in the file the project will open.
 *
 * The file is the one `project.json` names now. A schema whose entry is gone from it (deleted in another window) is
 * saved all the same, under its id and name, and its entry comes back: into its previous file while that is free,
 * else under the next free name (`freeFileFor`). So is a schema whose path is given to another between the two reads
 * of `project.json`; the file written there is then removed if it still is of this schema. When the second read names
 * another file for this schema than the one written, or has lost the entry the first read had together with its file,
 * the save is repeated from the start: into that file, or as for a schema gone from `project.json` (FR-19).
 *
 * A save of a schema whose entry is gone from `project.json` and whose file is not its own says so, passed or failed:
 * `lost` of the result, `schemaLost` of the error. So does one whose path was given to another between the two reads.
 * Each run of a repeated save answers for itself.
 *
 * A save that put the schema file where there was none answers as when the entry comes back, so that the contracts
 * follow, also when `project.json` had the entry all along or is not there: the schema is in `restored`, a failure
 * after the file carries `schemaLost`. `lost` of a passed save stays what it was.
 *
 * The file is read once before it is written. Under an entry that is there, or without `project.json`: a file that
 * holds another schema is refused (`schema_mismatch`; `manifest_unreadable` without `schemaWritten` when
 * `project.json` cannot be read), one of this schema in a newer format is `newer_version`, a read failure is `io`.
 * None of these writes anything. A file that is not there or does not say whose it is gets written.
 */
export async function saveSchema(
  adapter: StorageAdapter,
  project: Project,
  schema: SchemaFile,
  options?: SaveSchemaOptions,
): Promise<ProjectResult<Project>> {
  // Whether this save wrote a file of the schema, in the first run or in the repeat: said with every later failure.
  let wrote = false;
  // `project.json` named another file after a write of this save, or lost the entry together with the file.
  let movedAway = false;
  // The schema was found lost: asked anew by every run.
  let lost = false;
  // The schema file was put where there was none, so its contracts follow: asked anew by every run, as `lost`.
  let filled = false;
  // The file of the schema was left as it lay: asked anew by every run.
  let kept = false;
  const save = async (moved: MovedFileRefusal): Promise<ProjectResult<Project>> => {
    lost = false;
    filled = false;
    kept = false;
    const located = locate(adapter, project, schema.id);

    if (!located.ok) {
      return located;
    }

    const { index } = located.value;

    // A project.json of a newer format means a project of a newer app: its schema files are not written either.
    // Any other unreadable one still gets the schema (the user's data wins), see below.
    // Nor is anything written into a folder that holds another project: no schema of this one is lost there.
    const before = await readManifestOnDisk(adapter, project.dir, project.manifest.id);

    if (
      !before.ok &&
      (before.error.code === PROJECT_ERROR.projectMismatch ||
        before.error.reason === PROJECT_ERROR.newerVersion)
    ) {
      return before;
    }

    const disk = before.ok ? before.value : null;
    const entry = disk?.schemas.find((e) => e.id === schema.id);
    const known = entry?.file ?? project.manifest.schemas[index]!.file;

    if (!isSchemaPath(known)) {
      return fail({
        code: PROJECT_ERROR.unsafePath,
        path: adapter.join(project.dir, known),
        schemaId: schema.id,
      });
    }

    const freeFile = (now: Project['manifest']) => {
      const others = [...now.schemas, ...project.manifest.schemas].filter(
        (e) => e.id !== schema.id,
      );

      return freeFileFor(adapter, project.dir, known, others, schema.id);
    };

    let file = known;
    let absent: boolean;
    // the file of the schema lies there and only its entry is to be written
    let recordOnly = false;

    if (disk !== null && entry === undefined) {
      const free = await freeFile(disk);

      if (!free.ok) {
        return free;
      }

      file = free.value.file;
      lost = !free.value.own;
      recordOnly = options?.onlyGone === true && !lost;
      // the entry may be back by the second read: the contracts follow then too
      absent = lost;
    } else {
      const owner = await ownerOfCandidate(adapter, project.dir, known, schema.id);

      if (!owner.ok) {
        return owner;
      }

      // with `project.json` unreadable that is the error told, and nothing is written for it either
      if (owner.value.kind === SCHEMA_OWNER.foreign) {
        return before.ok
          ? fail({
              code: PROJECT_ERROR.schemaMismatch,
              path: adapter.join(project.dir, known),
              schemaId: owner.value.id,
            })
          : before;
      }

      absent = owner.value.kind === SCHEMA_OWNER.absent;

      if (options?.onlyGone && owner.value.kind === SCHEMA_OWNER.own) {
        kept = true;

        if (!before.ok) {
          return before;
        }

        if (disk !== null) {
          return ok(project);
        }

        // without `project.json` the entry is missing too
        recordOnly = true;
      }
    }

    const path = adapter.join(project.dir, file);

    kept = recordOnly;

    if (!recordOnly) {
      const written = await writeSchema(adapter, path, schema);

      if (!written.ok) {
        return written;
      }

      wrote = true;
    }

    filled = absent;
    movedAway = false;
    const now = timestamp(options);
    const schemas = project.manifest.schemas.map((e, i) =>
      i === index ? { ...e, file, name: schema.name, updatedAt: now } : e,
    );
    const next = touched(project, { schemas }, now);
    const saved = await writeManifest(adapter, project.dir, next, undefined, {
      // the entry alone takes no `moved`: its repeat would remove the file of the first run, not written by this save
      own: recordOnly
        ? { id: schema.id, sets: ['name', 'updatedAt'], fileAlone: true }
        : {
            id: schema.id,
            sets: ['name', 'updatedAt'],
            fileAlone: true,
            moved: (file) => {
              movedAway = true;

              return moved(file);
            },
            seen: entry !== undefined,
          },
      onTaken: async (fresh) => {
        lost = true;
        const free = await freeFile(fresh);

        if (!free.ok) {
          return free;
        }

        const next = adapter.join(project.dir, free.value.file);
        const moved = await writeSchema(adapter, next, schema);

        if (!moved.ok) {
          return moved;
        }

        if (recordOnly) {
          wrote = true;
        } else {
          await removeIfOwnedBy(adapter, path, 'id', schema.id);
        }

        return ok(free.value.file);
      },
    });

    return saved;
  };

  const saved = await onSchemaFile(adapter, project.dir, schema.id, save);
  // not when a run of this save wrote the file that is left
  const sheet = kept && !wrote ? { sheetKept: true as const } : {};

  if (saved.ok) {
    const answer = { ...saved, ...sheet, ...(lost ? { lost: true as const } : {}) };

    return filled
      ? { ...answer, restored: [...new Set([...(saved.restored ?? []), schema.id])] }
      : answer;
  }

  // in a folder of another project no schema counts as lost
  const elsewhere = saved.error.code === PROJECT_ERROR.projectMismatch;

  return fail({
    ...saved.error,
    ...sheet,
    ...(wrote ? { schemaWritten: true as const } : {}),
    ...(movedAway ? { schemaMoved: true as const } : {}),
    ...((lost || filled) && !elsewhere ? { schemaLost: true as const } : {}),
    // removed from the project, not only its file erased: named beside the others that are lost (SSD-835)
    ...(lost && !elsewhere ? { gone: [...new Set([...(saved.error.gone ?? []), schema.id])] } : {}),
  });
}
