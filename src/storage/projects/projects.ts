import { newId } from '../../model';
import type { ProjectFile, SchemaFile } from '../../model';
import type { StorageAdapter } from '../adapter';
import { isTempFileName } from '../adapters/temp-file-name';
import { StorageError } from '../errors';
import {
  parseProjectFile,
  parseSchemaFile,
  serializeProject,
  serializeSchema,
} from '../serialization';
import type { FormatResult } from '../serialization';
import { slugify, uniqueName } from './naming';
import type { ClockOptions, Project, ProjectError, ProjectListing, ProjectResult } from './types';

const MANIFEST_FILE = 'project.json';
const SCHEMAS_DIR = 'schemas';
const SCHEMA_EXTENSION = '.json';
const NEW_SCHEMA_KIND = 'architecture';

const ok = <T>(value: T): ProjectResult<T> => ({ ok: true, value });
const fail = (error: ProjectError): { ok: false; error: ProjectError } => ({ ok: false, error });

function fromStorage(error: unknown, path: string): ProjectError {
  if (error instanceof StorageError) {
    const at = error.path ?? path;
    return error.code === 'not_found'
      ? { code: 'not_found', path: at }
      : { code: 'io', path: at, storageCode: error.code };
  }
  return { code: 'io', path };
}

function fromFormat<T>(
  result: Extract<FormatResult<T>, { ok: false }>,
  path: string,
): ProjectError {
  const newer = result.errors.some((error) => error.code === 'newer_version');
  return { code: newer ? 'newer_version' : 'corrupt', path, formatErrors: result.errors };
}

/** Runs one storage step; a StorageError becomes a `ProjectError`. */
async function attempt<T>(path: string, step: () => Promise<T>): Promise<ProjectResult<T>> {
  try {
    return ok(await step());
  } catch (error) {
    return fail(fromStorage(error, path));
  }
}

async function readParsed<T>(
  adapter: StorageAdapter,
  path: string,
  parse: (text: string) => FormatResult<T>,
): Promise<ProjectResult<T>> {
  const read = await attempt(path, () => adapter.readText(path));
  if (!read.ok) return read;
  const parsed = parse(read.value);
  return parsed.ok ? ok(parsed.data) : fail(fromFormat(parsed, path));
}

const invalidName = (path: string): ProjectError => ({ code: 'invalid_name', path });

/** The name as stored, or null when nothing is left after trimming. */
function cleanName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed === '' ? null : trimmed;
}

const timestamp = (options: ClockOptions | undefined): string =>
  (options?.now?.() ?? new Date()).toISOString();

const lowerNames = (entries: readonly { name: string }[]): Set<string> =>
  new Set(entries.map((entry) => entry.name.toLowerCase()));

function manifestPath(adapter: StorageAdapter, dir: string): string {
  return adapter.join(dir, MANIFEST_FILE);
}

/**
 * Writes `project.json`, keeping the schema entries another writer added since this copy was read: the file on
 * disk is read again first, and its entries whose id is not in `manifest` are appended after ours, in disk order.
 * Our own entries win over the disk's for the same id. `removedId` is the entry this operation deletes, so the
 * merge does not bring it back. A manifest that cannot be read or parsed is not merged: it is overwritten, as
 * before. The project returned holds what was written. Between the re-read and the write another writer can
 * still get in; that window is not closed here.
 */
async function writeManifest(
  adapter: StorageAdapter,
  dir: string,
  manifest: ProjectFile,
  removedId?: string,
): Promise<ProjectResult<Project>> {
  const path = manifestPath(adapter, dir);
  const onDisk = await readParsed(adapter, path, parseProjectFile);
  let merged = manifest;
  if (onDisk.ok) {
    const known = new Set(manifest.schemas.map((entry) => entry.id));
    const added = onDisk.value.schemas.filter(
      (entry) => !known.has(entry.id) && entry.id !== removedId,
    );
    if (added.length > 0) merged = { ...manifest, schemas: [...manifest.schemas, ...added] };
  }
  const written = await attempt(path, () => adapter.writeText(path, serializeProject(merged)));
  return written.ok ? ok({ dir, manifest: merged }) : written;
}

async function readProject(adapter: StorageAdapter, dir: string): Promise<ProjectResult<Project>> {
  const read = await readParsed(adapter, manifestPath(adapter, dir), parseProjectFile);
  return read.ok ? ok({ dir, manifest: read.value }) : read;
}

/**
 * Deletes the temporary files an interrupted write left in `dir` (only names of our own template, only files).
 * Best effort: nothing here can fail the caller. A write of another process in progress right now loses its
 * temporary file and fails with an error (no silent loss); accepted for now.
 */
async function removeLeftoverTempFiles(adapter: StorageAdapter, dir: string): Promise<void> {
  try {
    for (const entry of await adapter.list(dir)) {
      if (entry.kind !== 'file' || !isTempFileName(entry.name)) continue;
      try {
        await adapter.remove(adapter.join(dir, entry.name));
      } catch {
        // Left for the next open.
      }
    }
  } catch {
    // No such folder (`schemas/` may be missing) or it cannot be listed.
  }
}

/** Reads `<dir>/project.json`, then clears leftover temporary files from `<dir>` and `<dir>/schemas`. */
export async function openProject(
  adapter: StorageAdapter,
  dir: string,
): Promise<ProjectResult<Project>> {
  const opened = await readProject(adapter, dir);
  if (opened.ok) {
    await removeLeftoverTempFiles(adapter, dir);
    await removeLeftoverTempFiles(adapter, adapter.join(dir, SCHEMAS_DIR));
  }
  return opened;
}

/**
 * One entry per folder of `root` that has a `project.json`; files and folders without one are skipped.
 * A project that cannot be read is an entry with `error`, the rest are unaffected. A missing `root` is the
 * first-run state and gives `[]`; any other failure to list `root` is an error.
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
    entries.push(
      opened.ok ? { dir, manifest: opened.value.manifest } : { dir, error: opened.error },
    );
  }
  return ok(entries);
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
  const made = await attempt(dir, async () => {
    await adapter.mkdir(adapter.join(dir, SCHEMAS_DIR));
  });
  if (!made.ok) return made;

  const now = timestamp(options);
  // project.json goes last: until it exists the folder is not a project and `listProjects` skips it.
  return writeManifest(adapter, dir, {
    formatVersion: 1,
    id: newId('prj'),
    name: title,
    createdAt: now,
    updatedAt: now,
    schemas: [],
  });
}

type Located = { path: string; index: number };

/** Where the schema file lives and where its entry is; the path is refused when it could leave `schemas/`. */
function locate(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
): ProjectResult<Located> {
  const index = project.manifest.schemas.findIndex((entry) => entry.id === schemaId);
  const entry = project.manifest.schemas[index];
  if (entry === undefined) return fail({ code: 'schema_not_found', path: project.dir, schemaId });
  const path = adapter.join(project.dir, entry.file);
  const segments = entry.file.split('/');
  const safe =
    segments.length > 1 &&
    segments[0] === SCHEMAS_DIR &&
    segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
  return safe ? ok({ path, index }) : fail({ code: 'unsafe_path', path, schemaId });
}

/** Reads and checks a schema file. */
export async function loadSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
): Promise<ProjectResult<SchemaFile>> {
  const located = locate(adapter, project, schemaId);
  if (!located.ok) return located;
  const read = await readParsed(adapter, located.value.path, parseSchemaFile);
  // A save finds the entry by the id inside the file; a mismatch would make it overwrite another schema's file.
  if (read.ok && read.value.id !== schemaId)
    return fail({ code: 'corrupt', path: located.value.path });
  return read;
}

function touched(project: Project, changes: Partial<ProjectFile>, now: string): ProjectFile {
  return { ...project.manifest, ...changes, updatedAt: now };
}

/**
 * Adds an empty schema (kind `architecture`) at the end of the project's list. The schema file is written
 * first and `project.json` second, so a failure in between leaves an unreferenced file, never a dangling entry.
 */
export async function createSchema(
  adapter: StorageAdapter,
  project: Project,
  name: string,
  options?: ClockOptions,
): Promise<ProjectResult<{ project: Project; schema: SchemaFile }>> {
  const title = cleanName(name);
  if (title === null) return fail(invalidName(project.dir));

  // Without project.json the folder was deleted or renamed; the mkdir below would bring a ghost project back.
  const manifest = manifestPath(adapter, project.dir);
  const present = await attempt(manifest, () => adapter.exists(manifest));
  if (!present.ok) return present;
  if (!present.value) return fail({ code: 'not_found', path: manifest });

  const schemasDir = adapter.join(project.dir, SCHEMAS_DIR);
  const onDisk = await attempt(schemasDir, async () => {
    await adapter.mkdir(schemasDir);
    return adapter.list(schemasDir);
  });
  if (!onDisk.ok) return onDisk;

  const taken = lowerNames(onDisk.value);
  for (const entry of project.manifest.schemas)
    taken.add(entry.file.split('/').pop()?.toLowerCase() ?? '');
  const stem = uniqueName(slugify(title, 'schema'), SCHEMA_EXTENSION, taken);
  const file = `${SCHEMAS_DIR}/${stem}${SCHEMA_EXTENSION}`;

  const usedIds = new Set(project.manifest.schemas.map((entry) => entry.id));
  let id = newId('sch');
  while (usedIds.has(id)) id = newId('sch');
  const schema: SchemaFile = {
    formatVersion: 1,
    id,
    kind: NEW_SCHEMA_KIND,
    name: title,
    nodes: [],
    edges: [],
    layout: { nodes: {}, edges: {} },
  };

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
}

/**
 * Changes the name in the schema file and in `project.json`; the file name stays. Same write order as `createSchema`.
 * When the `project.json` write fails, the schema file is put back to the exact text it had before (best effort)
 * and the original `project.json` error is returned, so the two names still agree; if the rollback fails too,
 * the original error is still the one returned.
 */
export async function renameSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  name: string,
  options?: ClockOptions,
): Promise<ProjectResult<Project>> {
  const title = cleanName(name);
  if (title === null) return fail(invalidName(project.dir));
  const located = locate(adapter, project, schemaId);
  if (!located.ok) return located;
  const { path, index } = located.value;

  // The raw text, not a re-serialisation: the rollback must restore the file byte for byte.
  const read = await attempt(path, () => adapter.readText(path));
  if (!read.ok) return read;
  const before = read.value;
  const parsed = parseSchemaFile(before);
  if (!parsed.ok) return fail(fromFormat(parsed, path));
  const written = await attempt(path, () =>
    adapter.writeText(path, serializeSchema({ ...parsed.data, name: title })),
  );
  if (!written.ok) return written;

  const now = timestamp(options);
  const schemas = project.manifest.schemas.map((entry, i) =>
    i === index ? { ...entry, name: title, updatedAt: now } : entry,
  );
  const saved = await writeManifest(adapter, project.dir, touched(project, { schemas }, now));
  if (!saved.ok) await attempt(path, () => adapter.writeText(path, before));
  return saved;
}

/**
 * Drops the schema from `project.json`, then deletes its file. `project.json` goes first: a file left behind
 * (the removal is best effort) is harmless, an entry without a file is not.
 */
export async function deleteSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  options?: ClockOptions,
): Promise<ProjectResult<Project>> {
  const located = locate(adapter, project, schemaId);
  if (!located.ok) return located;
  const { path, index } = located.value;

  const schemas = project.manifest.schemas.filter((_, i) => i !== index);
  const saved = await writeManifest(
    adapter,
    project.dir,
    touched(project, { schemas }, timestamp(options)),
    schemaId,
  );
  if (!saved.ok) return saved;
  await attempt(path, () => adapter.remove(path));
  return saved;
}

/**
 * Writes the schema into its file, then sets `updatedAt` (the project's and this schema's entry's) and the schema's
 * name (taken from `schema.name`) in `project.json`. The schema must already be in the project. If the `project.json` write fails, the error is
 * returned and nothing is rolled back: the schema file already holds the new data (the user's data wins), while
 * `project.json` keeps the previous name and `updatedAt`. The schema file is the source of truth for the name;
 * the next successful save brings `project.json` back in line.
 */
export async function saveSchema(
  adapter: StorageAdapter,
  project: Project,
  schema: SchemaFile,
  options?: ClockOptions,
): Promise<ProjectResult<Project>> {
  const located = locate(adapter, project, schema.id);
  if (!located.ok) return located;
  const { path, index } = located.value;

  const written = await attempt(path, () => adapter.writeText(path, serializeSchema(schema)));
  if (!written.ok) return written;
  const now = timestamp(options);
  const schemas = project.manifest.schemas.map((entry, i) =>
    i === index ? { ...entry, name: schema.name, updatedAt: now } : entry,
  );
  return writeManifest(adapter, project.dir, touched(project, { schemas }, now));
}
