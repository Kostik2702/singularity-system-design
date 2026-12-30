import type { MovedFileRefusal } from '@/common/types/storage/projects/manifest';
import type { ClockOptions, Project, ProjectResult } from '@/common/types/storage/projects/project';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import type {
  RenameChecked,
  RenameFound,
  RenameRun,
  RenamedSheet,
  SchemaNaming,
  SchemaRename,
} from '@/common/types/storage/projects/schema/rename-schema';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import { parseSchemaFile } from '@/storage/serialization';
import {
  heldBySchema,
  removeIfOwnedBy,
  schemaFileOwner,
  schemaOwnerOf,
} from '@/storage/projects/contracts/sweep';
import {
  lostSchemas,
  readManifestOnDisk,
  timestamp,
  touched,
  withLost,
  writeChangedManifest,
} from '@/storage/projects/manifest/manifest';
import { cleanName } from '@/storage/projects/naming';
import { attempt, fail, fromFormat, invalidName } from '@/storage/projects/result';
import { onSchemaFile, withHolder, writeSchema } from './schema-file';
import { isSchemaPath, locate } from './schema-path';

/**
 * The schema file first, then `project.json`. When the second write fails, the file gets its old
 * bytes back, but only while it still holds this schema. See docs/code/storage.md
 */
export function renameSchema(
  { adapter, project }: ProjectInStorage,
  { schemaId, name }: SchemaNaming,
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

  // Another project in the folder is told before anything its schema files could say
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
  const entry = disk?.schemas.find((candidate) => candidate.id === schemaId);
  const isRemoved = disk !== null && entry === undefined;
  // A refusal for a schema that was removed from the project says so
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
    // The entry is gone: the file is judged by what it holds after the lost ones were read
    run.read = await attempt(run.path, () => adapter.readBytes(run.path));
    noteIfAway(lost, schemaId, run.read);
  }

  return checkRenamed(rename, run, { readable, disk, entry, lost });
}

// Gone or another's by now, though `lostSchemas` saw it in place: lost all the same
function noteIfAway(lost: string[], schemaId: string, read: ProjectResult<Uint8Array>): void {
  const isAway = read.ok
    ? schemaOwnerOf(read.value, schemaId).kind === SCHEMA_OWNER.foreign
    : read.error.code === PROJECT_ERROR.notFound;

  if (isAway && !lost.includes(schemaId)) {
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
  // Decoded the way `readText` does it (a leading BOM dropped, bad sequences replaced)
  const parsed = parseSchemaFile(new TextDecoder().decode(before));

  const isGone = disk !== null && entry === undefined;

  if (isGone && isNoLongerOwn(disk, { parsed, before, file }, schemaId)) {
    return withLost(schemaNotFound(rename), lost, schemaId);
  }

  // The errors of the schema file come before those of project.json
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

  // The name of this schema never goes into the file of another; asked of the bytes read above
  const owner = parsed.data.id === schemaId ? null : schemaOwnerOf(before, schemaId);

  if (owner?.kind === SCHEMA_OWNER.foreign) {
    return fail({ code: PROJECT_ERROR.schemaMismatch, path, schemaId: owner.id });
  }

  return writeName(rename, run, { data: parsed.data, before, hasSeenEntry: entry !== undefined });
}

function schemaNotFound({ project, schemaId }: SchemaRename): ProjectResult<never> {
  return fail({ code: PROJECT_ERROR.schemaNotFound, path: project.dir, schemaId });
}

// The entry is gone: the file is not this schema's by what it holds, or its path is another schema's by now
function isNoLongerOwn(
  disk: Project['manifest'],
  { parsed, before, file }: RenamedSheet,
  schemaId: string,
): boolean {
  const held = heldBySchema(disk.schemas);
  const isAnother = parsed.ok
    ? parsed.data.id !== schemaId
    : schemaOwnerOf(before, schemaId).kind === SCHEMA_OWNER.foreign;

  return isAnother || held(file);
}

/** The schema file first, `project.json` second; the file is put back when the second fails. */
async function writeName(
  rename: SchemaRename,
  { title, index, file, path, moved }: RenameRun,
  { data, before, hasSeenEntry }: RenameChecked,
): Promise<ProjectResult<Project>> {
  const { adapter, project, schemaId } = rename;
  const written = await writeSchema(adapter, path, { ...data, name: title });

  if (!written.ok) {
    return written;
  }

  const now = timestamp(rename.options);
  const schemas = project.manifest.schemas.map((entry, i) =>
    i === index ? { ...entry, file, name: title, updatedAt: now } : entry,
  );
  let isTaken = false;
  const next = touched(project, { schemas }, now);
  const saved = await writeChangedManifest({ adapter, dir: project.dir }, next, {
    own: { id: schemaId, sets: ['name', 'updatedAt'], isFileAlone: true, moved, hasSeenEntry },
    onTaken: async () => {
      isTaken = true;
      await removeIfOwnedBy(adapter, path, { key: 'id', schemaId });

      return withLost(schemaNotFound(rename), [schemaId], schemaId);
    },
  });

  // A file whose path was given away is not put back: it would replace the schema that has it now; nor is one
  // in a folder that holds another project by now
  if (!saved.ok && !isTaken && saved.error.code !== PROJECT_ERROR.projectMismatch) {
    // The file may have changed hands since it was written: only one that still is this one's
    const owner = await schemaFileOwner(adapter, path, schemaId);

    if (owner.ok && owner.value.kind === SCHEMA_OWNER.own) {
      await attempt(path, () => adapter.writeBytes(path, before));
    }
  }

  return saved;
}
