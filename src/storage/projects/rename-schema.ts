import type { StorageAdapter } from '../../common/types/storage/adapter';
import type { MovedFileRefusal } from '../../common/types/storage/manifest';
import type { ClockOptions, Project, ProjectResult } from '../../common/types/storage/project';
import type {
  RenameChecked,
  RenameFound,
  RenameRun,
  RenamedSheet,
  SchemaRename,
} from '../../common/types/storage/rename-schema';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { SCHEMA_OWNER } from '../../common/constants/storage/schema-owner';
import { parseSchemaFile } from '../serialization';
import { heldBySchema, removeIfOwnedBy, schemaFileOwner, schemaOwnerOf } from './contracts-sweep';
import {
  lostSchemas,
  readManifestOnDisk,
  timestamp,
  touched,
  withLost,
  writeChangedManifest,
} from './manifest';
import { cleanName } from './naming';
import { attempt, fail, fromFormat, invalidName } from './result';
import { onSchemaFile, withHolder, writeSchema } from './schema-file';
import { isSchemaPath, locate } from './schema-path';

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
  const rename: SchemaRename = { adapter, project, schemaId, name, options };

  return onSchemaFile({ adapter, dir: project.dir }, schemaId, (moved) => runRename(rename, moved));
}

async function runRename(
  rename: SchemaRename,
  moved: MovedFileRefusal,
): Promise<ProjectResult<Project>> {
  const { adapter, project, schemaId } = rename;
  const title = cleanName(rename.name);

  if (title === null) {
    return fail(invalidName(project.dir));
  }

  const located = locate(adapter, project, schemaId);

  if (!located.ok) {
    return located;
  }

  const { index, path, entry } = located.value;
  const { file } = entry;
  // The raw bytes, not a re-serialisation: the rollback must restore the file byte for byte.
  const read = await attempt(path, () => adapter.readBytes(path));
  const readable = await readManifestOnDisk(adapter, project.dir, project.manifest.id);

  // another project in the folder is told before anything its schema files could say
  if (!readable.ok && readable.error.code === PROJECT_ERROR.projectMismatch) {
    return readable;
  }

  return followEntry(rename, { title, index, file, path, read, moved }, readable);
}

/** The file to rename is the one `project.json` names now; it is read again when that differs from memory. */
async function followEntry(
  rename: SchemaRename,
  run: RenameRun,
  readable: RenameFound['readable'],
): Promise<ProjectResult<Project>> {
  const { adapter, project, schemaId } = rename;
  const disk = readable.ok ? readable.value : null;
  const entry = disk?.schemas.find((e) => e.id === schemaId);
  const isRemoved = disk !== null && entry === undefined;
  // a refusal for a schema that was removed from the project says so (SSD-835)
  const lost = isRemoved
    ? await lostSchemas({ adapter, dir: project.dir }, project.manifest, disk)
    : [];

  if (entry !== undefined && entry.file !== run.file) {
    run.file = entry.file;
    run.path = adapter.join(project.dir, run.file);

    if (!isSchemaPath(run.file)) {
      return fail({ code: PROJECT_ERROR.unsafePath, path: run.path, schemaId });
    }

    run.read = await attempt(run.path, () => adapter.readBytes(run.path));
  } else if (isRemoved) {
    // the entry is gone: the file is judged by what it holds after the lost ones were read (SSD-944)
    run.read = await attempt(run.path, () => adapter.readBytes(run.path));
    noteIfAway(lost, schemaId, run.read);
  }

  return checkRenamed(rename, run, { readable, disk, entry, lost });
}

// gone or another's by now, though `lostSchemas` saw it in place: lost all the same
function noteIfAway(lost: string[], schemaId: string, read: ProjectResult<Uint8Array>): void {
  const away = read.ok
    ? schemaOwnerOf(read.value, schemaId).kind === SCHEMA_OWNER.foreign
    : read.error.code === PROJECT_ERROR.notFound;

  if (away && !lost.includes(schemaId)) {
    lost.push(schemaId);
  }
}

async function checkRenamed(
  rename: SchemaRename,
  run: RenameRun,
  { readable, disk, entry, lost }: RenameFound,
): Promise<ProjectResult<Project>> {
  const { project, schemaId } = rename;
  const { path, file, read } = run;

  if (!read.ok) {
    return withLost(read, lost, schemaId);
  }

  const before = read.value;
  // decoded the way `readText` does it (a leading BOM dropped, bad sequences replaced)
  const parsed = parseSchemaFile(new TextDecoder().decode(before));

  const isGone = disk !== null && entry === undefined;

  if (isGone && isNoLongerOwn(disk, { parsed, before, file }, schemaId)) {
    return withLost(schemaNotFound(rename), lost, schemaId);
  }

  // the errors of the schema file come before those of project.json
  if (!parsed.ok) {
    const error = withHolder(
      fromFormat(parsed, path),
      { content: before, schemaId },
      { manifest: project.manifest, disk },
    );

    return withLost(fail(error), lost, schemaId);
  }

  if (!readable.ok) {
    return readable;
  }

  // the name of this schema never goes into the file of another; asked of the bytes read above
  const owner = parsed.data.id === schemaId ? null : schemaOwnerOf(before, schemaId);

  if (owner?.kind === SCHEMA_OWNER.foreign) {
    return fail({ code: PROJECT_ERROR.schemaMismatch, path, schemaId: owner.id });
  }

  return writeName(rename, run, { data: parsed.data, before, seen: entry !== undefined });
}

function schemaNotFound({ project, schemaId }: SchemaRename): ProjectResult<never> {
  return fail({ code: PROJECT_ERROR.schemaNotFound, path: project.dir, schemaId });
}

// the entry is gone: the file is not this schema's by what it holds, or its path is another schema's by now
function isNoLongerOwn(
  disk: Project['manifest'],
  { parsed, before, file }: RenamedSheet,
  schemaId: string,
): boolean {
  const held = heldBySchema(disk.schemas);
  const another = parsed.ok
    ? parsed.data.id !== schemaId
    : schemaOwnerOf(before, schemaId).kind === SCHEMA_OWNER.foreign;

  return another || held(file);
}

/** The schema file first, `project.json` second; the file is put back when the second fails. */
async function writeName(
  rename: SchemaRename,
  { title, index, file, path, moved }: RenameRun,
  { data, before, seen }: RenameChecked,
): Promise<ProjectResult<Project>> {
  const { adapter, project, schemaId } = rename;
  const written = await writeSchema(adapter, path, { ...data, name: title });

  if (!written.ok) {
    return written;
  }

  const now = timestamp(rename.options);
  const schemas = project.manifest.schemas.map((e, i) =>
    i === index ? { ...e, file, name: title, updatedAt: now } : e,
  );
  let taken = false;
  const next = touched(project, { schemas }, now);
  const saved = await writeChangedManifest({ adapter, dir: project.dir }, next, {
    own: { id: schemaId, sets: ['name', 'updatedAt'], fileAlone: true, moved, seen },
    onTaken: async () => {
      taken = true;
      await removeIfOwnedBy(adapter, path, { key: 'id', schemaId });

      return withLost(schemaNotFound(rename), [schemaId], schemaId);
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
}
