import { ID_PREFIX, PROJECT_FORMAT_VERSION, emptySchema, newId } from '../../model';
import type { SchemaFile } from '../../model';
import type { StorageAdapter } from '../adapter';
import { parseSchemaFile, serializeSchema } from '../serialization';
import { freeSchemaStem, removeFilesOfDeleted, removeOrphanContracts } from './contracts-sweep';
import { removeLeftoverTempFiles } from './leftovers';
import {
  manifestPath,
  readManifestOnDisk,
  readProject,
  timestamp,
  touched,
  writeManifest,
} from './manifest';
import { cleanName, lowerNames, slugify, uniqueName } from './naming';
import { attempt, fail, fromFormat, invalidName, ok, readParsed } from './result';
import { SCHEMAS_DIR, locate } from './schema-path';
import type { ClockOptions, Project, ProjectListing, ProjectResult } from './types';
import { enqueueWrite, writesInProgress } from './write-queue';

const SCHEMA_EXTENSION = '.json';
const NEW_SCHEMA_KIND = 'architecture';

/**
 * Reads `<dir>/project.json`, then clears leftover temporary files from `<dir>` and `<dir>/schemas`, and the contracts
 * files of schemas that are gone (`removeOrphanContracts`: judged by the name and by the `schemaId` inside).
 *
 * Storage contract: the read waits for every write of this project (`saveSchema`, `createSchema`, `renameSchema`,
 * `deleteSchema`) that was started before this call, so it never returns what a write still running is about to
 * replace, and the cleanup never removes the temporary file of such a write. A write started after the call is
 * not waited for. Other projects are not waited for.
 */
export async function openProject(
  adapter: StorageAdapter,
  dir: string,
): Promise<ProjectResult<Project>> {
  await writesInProgress(adapter, dir);
  const opened = await readProject(adapter, dir);
  if (opened.ok) {
    await removeLeftoverTempFiles(adapter, dir);
    await removeLeftoverTempFiles(adapter, adapter.join(dir, SCHEMAS_DIR));
    await removeOrphanContracts(adapter, opened.value);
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
  if (!listed.ok) return listed.error.code === 'not_found' ? ok([]) : listed;
  const entries: ProjectListing[] = [];
  for (const entry of listed.value) {
    if (entry.kind !== 'dir') continue;
    const dir = adapter.join(root, entry.name);
    const manifest = manifestPath(adapter, dir);
    const found = await attempt(manifest, () => adapter.exists(manifest));
    if (!found.ok) {
      entries.push({ dir, error: found.error });
      continue;
    }
    if (!found.value) continue;
    const opened = await readProject(adapter, dir);
    entries.push(opened.ok ? opened.value : { dir, error: opened.error });
  }
  return ok(entries.sort(compareListings));
}

const byFolderName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function updatedAtMs(listing: Project): number {
  const ms = Date.parse(listing.manifest.updatedAt);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

function compareListings(a: ProjectListing, b: ProjectListing): number {
  const aBroken = 'error' in a;
  const bBroken = 'error' in b;
  if (aBroken || bBroken) {
    return aBroken === bBroken ? byFolderName(a.dir, b.dir) : aBroken ? 1 : -1;
  }
  const aMs = updatedAtMs(a);
  const bMs = updatedAtMs(b);
  if (aMs === bMs) return byFolderName(a.dir, b.dir);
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
  if (title === null) return fail(invalidName(root));

  const siblings = await attempt(root, async () => {
    await adapter.mkdir(root);
    return adapter.list(root);
  });
  if (!siblings.ok) return siblings;

  const dir = adapter.join(
    root,
    uniqueName(slugify(title, 'project'), '', lowerNames(siblings.value)),
  );
  // Only a folder this call brings into being may be removed on failure, so ask before mkdir (which is a no-op on an existing one).
  const absent = await attempt(dir, async () => !(await adapter.exists(dir)));
  if (!absent.ok) return absent;
  const made = await attempt(dir, async () => {
    await adapter.mkdir(adapter.join(dir, SCHEMAS_DIR));
  });
  if (!made.ok) {
    if (absent.value) await removeCreatedDir(adapter, dir);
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
  if (!written.ok && absent.value) await removeCreatedDir(adapter, dir);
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
): Promise<ProjectResult<SchemaFile>> {
  // taken before the first await: a write queued after this call is not this read's business
  const pending = writesInProgress(adapter, project.dir);
  const located = locate(adapter, project, schemaId);
  if (!located.ok) return located;
  await pending;
  const read = await readParsed(adapter, located.value.path, parseSchemaFile);
  // A save finds the entry by the id inside the file; a mismatch would make it overwrite another schema's file.
  if (read.ok && read.value.id !== schemaId)
    return fail({ code: 'corrupt', path: located.value.path });
  return read;
}

/**
 * Adds an empty schema (kind `architecture`) at the end of the project's list. The schema file is written
 * first and `project.json` second, so a failure in between leaves an unreferenced file, never a dangling entry.
 * A `project.json` that cannot be read is refused before the first write (`manifest_unreadable`): nothing is created.
 */
export function createSchema(
  adapter: StorageAdapter,
  project: Project,
  name: string,
  options?: ClockOptions,
): Promise<ProjectResult<{ project: Project; schema: SchemaFile }>> {
  return enqueueWrite(adapter, project.dir, async () => {
    const title = cleanName(name);
    if (title === null) return fail(invalidName(project.dir));

    // Without project.json the folder was deleted or renamed; the mkdir below would bring a ghost project back.
    const manifest = manifestPath(adapter, project.dir);
    const present = await attempt(manifest, () => adapter.exists(manifest));
    if (!present.ok) return present;
    if (!present.value) return fail({ code: 'not_found', path: manifest });
    // an unreadable project.json is refused before anything is created: no schemas/ folder, no orphan schema file
    const readable = await readManifestOnDisk(adapter, project.dir);
    if (!readable.ok) return readable;

    const schemasDir = adapter.join(project.dir, SCHEMAS_DIR);
    const onDisk = await attempt(schemasDir, async () => {
      await adapter.mkdir(schemasDir);
      return adapter.list(schemasDir);
    });
    if (!onDisk.ok) return onDisk;

    // a new schema takes no name whose contracts file is held by another schema or lies on disk (3.2.2)
    const stem = freeSchemaStem(slugify(title, 'schema'), onDisk.value, project.manifest.schemas);
    const file = `${SCHEMAS_DIR}/${stem}${SCHEMA_EXTENSION}`;

    const usedIds = new Set(project.manifest.schemas.map((entry) => entry.id));
    let id = newId(ID_PREFIX.schema);
    while (usedIds.has(id)) id = newId(ID_PREFIX.schema);
    const schema = emptySchema({ id, name: title, kind: NEW_SCHEMA_KIND });

    const filePath = adapter.join(project.dir, file);
    const written = await attempt(filePath, () =>
      adapter.writeText(filePath, serializeSchema(schema)),
    );
    if (!written.ok) return written;

    const now = timestamp(options);
    const next = touched(
      project,
      { schemas: [...project.manifest.schemas, { id, file, name: title, updatedAt: now }] },
      now,
    );
    const saved = await writeManifest(adapter, project.dir, next);
    return saved.ok ? ok({ project: saved.value, schema }) : saved;
  });
}

/**
 * Changes the name in the schema file and in `project.json`; the file name stays. Same write order as `createSchema`.
 * A `project.json` that cannot be read is refused before the first write (`manifest_unreadable`): nothing is written.
 * A missing one is not refused: the write brings it back. When the `project.json` write fails (the file may also break
 * after that check), the schema file is put back to the exact bytes it had before (best effort) and the original
 * `project.json` error is returned, so the two names still agree; if the rollback fails too, the original error is
 * still the one returned.
 */
export function renameSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  name: string,
  options?: ClockOptions,
): Promise<ProjectResult<Project>> {
  return enqueueWrite(adapter, project.dir, async () => {
    const title = cleanName(name);
    if (title === null) return fail(invalidName(project.dir));
    const located = locate(adapter, project, schemaId);
    if (!located.ok) return located;
    const { path, index } = located.value;

    // The raw bytes, not a re-serialisation: the rollback must restore the file byte for byte.
    const read = await attempt(path, () => adapter.readBytes(path));
    if (!read.ok) return read;
    const before = read.value;
    // decoded the way `readText` does it (a leading BOM dropped, bad sequences replaced)
    const parsed = parseSchemaFile(new TextDecoder().decode(before));
    if (!parsed.ok) return fail(fromFormat(parsed, path));
    // after the checks of the schema file, so its own errors come first
    const readable = await readManifestOnDisk(adapter, project.dir);
    if (!readable.ok) return readable;
    const written = await attempt(path, () =>
      adapter.writeText(path, serializeSchema({ ...parsed.data, name: title })),
    );
    if (!written.ok) return written;

    const now = timestamp(options);
    const schemas = project.manifest.schemas.map((entry, i) =>
      i === index ? { ...entry, name: title, updatedAt: now } : entry,
    );
    const saved = await writeManifest(adapter, project.dir, touched(project, { schemas }, now));
    if (!saved.ok) await attempt(path, () => adapter.writeBytes(path, before));
    return saved;
  });
}

/**
 * Drops the schema from `project.json`, then deletes its file and its contracts file. `project.json` goes first: a file
 * left behind (the removals are best effort and independent) is harmless, an entry without a file is not. Whose the two
 * files are is said by the ids inside them, not by the name: a file of a schema that stays is not removed, nor is one
 * that cannot be read (`removeFilesOfDeleted`). A schema file left behind stays in the folder for good, and so does the
 * contracts file next to it; a contracts file left alone is removed by the next `openProject` if its `schemaId` is that
 * of no schema.
 */
export function deleteSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  options?: ClockOptions,
): Promise<ProjectResult<Project>> {
  return enqueueWrite(adapter, project.dir, async () => {
    const located = locate(adapter, project, schemaId);
    if (!located.ok) return located;
    const { index } = located.value;

    const schemas = project.manifest.schemas.filter((_, i) => i !== index);
    const saved = await writeManifest(
      adapter,
      project.dir,
      touched(project, { schemas }, timestamp(options)),
      schemaId,
    );
    if (!saved.ok) return saved;
    await removeFilesOfDeleted(
      adapter,
      saved.value,
      project.manifest.schemas[index]!.file,
      schemaId,
    );
    return saved;
  });
}

/**
 * Writes the schema into its file, then sets `updatedAt` (the project's and this schema's entry's) and the schema's
 * name (taken from `schema.name`) in `project.json`. The schema must already be in the project. If the `project.json` write fails, the error is
 * returned and nothing is rolled back: the schema file already holds the new data (the user's data wins), while
 * `project.json` keeps the previous name and `updatedAt`. The schema file is the source of truth for the name;
 * the next successful save brings `project.json` back in line. A `project.json` that cannot be read (`corrupt`, `io`)
 * is that case: it is not overwritten, the schema file is written and the error is `manifest_unreadable` with
 * `schemaWritten`. A `project.json` of a newer format (`newer_version`) is refused before the schema file: nothing is written.
 */
export function saveSchema(
  adapter: StorageAdapter,
  project: Project,
  schema: SchemaFile,
  options?: ClockOptions,
): Promise<ProjectResult<Project>> {
  return enqueueWrite(adapter, project.dir, async () => {
    const located = locate(adapter, project, schema.id);
    if (!located.ok) return located;
    const { path, index } = located.value;

    // A project.json of a newer format means a project of a newer app: its schema files are not written either.
    // Any other unreadable one still gets the schema (the user's data wins), see below.
    const before = await readManifestOnDisk(adapter, project.dir);
    if (!before.ok && before.error.reason === 'newer_version') return before;

    const written = await attempt(path, () => adapter.writeText(path, serializeSchema(schema)));
    if (!written.ok) return written;
    const now = timestamp(options);
    const schemas = project.manifest.schemas.map((entry, i) =>
      i === index ? { ...entry, name: schema.name, updatedAt: now } : entry,
    );
    const saved = await writeManifest(adapter, project.dir, touched(project, { schemas }, now));
    return !saved.ok && saved.error.code === 'manifest_unreadable'
      ? fail({ ...saved.error, schemaWritten: true })
      : saved;
  });
}
