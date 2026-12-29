import type { SchemaFile } from '../../common/types/model/schema/schema';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import type { MovedFileRefusal } from '../../common/types/storage/manifest';
import type {
  Project,
  ProjectError,
  ProjectResult,
  ProjectSuccess,
  SaveSchemaOptions,
  WriteSigns,
} from '../../common/types/storage/project';
import type {
  AimedRun,
  DiskAnswer,
  SaveRun,
  SchemaSave,
} from '../../common/types/storage/save-schema';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { SCHEMA_OWNER } from '../../common/constants/storage/schema-owner';
import { ownerOfCandidate } from './contracts-sweep';
import { readManifestOnDisk } from './manifest';
import { fail, ok } from './result';
import { freeFileOf, writeTarget } from './save-schema-write';
import { onSchemaFile } from './schema-file';
import { isSchemaPath, locate } from './schema-path';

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
  const save: SchemaSave = {
    adapter,
    project,
    schema,
    options,
    wrote: false,
    movedAway: false,
    lost: false,
    filled: false,
    kept: false,
  };
  const saved = await onSchemaFile({ adapter, dir: project.dir }, schema.id, (moved) =>
    runSchemaSave(save, moved),
  );

  return saved.ok ? passedAnswer(save, saved) : failedAnswer(save, saved.error);
}

async function runSchemaSave(
  save: SchemaSave,
  moved: MovedFileRefusal,
): Promise<ProjectResult<Project>> {
  const { adapter, project, schema } = save;

  save.lost = false;
  save.filled = false;
  save.kept = false;
  const located = locate(adapter, project, schema.id);

  if (!located.ok) {
    return located;
  }

  const { index, entry } = located.value;

  // A project.json of a newer format means a project of a newer app: its schema files are not written either.
  // Any other unreadable one still gets the schema (the user's data wins), see below.
  // Nor is anything written into a folder that holds another project: no schema of this one is lost there.
  const before = await readManifestOnDisk(adapter, project.dir, project.manifest.id);

  if (!before.ok && refusesSchemaFile(before.error)) {
    return before;
  }

  return aimSave(save, { index, entry, moved }, before);
}

function refusesSchemaFile(error: ProjectError): boolean {
  return (
    error.code === PROJECT_ERROR.projectMismatch || error.reason === PROJECT_ERROR.newerVersion
  );
}

/** Where the run writes, by the entry `project.json` has now (`before`). */
async function aimSave(
  save: SchemaSave,
  run: SaveRun,
  before: ProjectResult<Project['manifest'] | null>,
): Promise<ProjectResult<Project>> {
  const { adapter, project, schema } = save;
  const disk = before.ok ? before.value : null;
  const entry = disk?.schemas.find((e) => e.id === schema.id);
  const known = entry?.file ?? run.entry.file;

  if (!isSchemaPath(known)) {
    return fail({
      code: PROJECT_ERROR.unsafePath,
      path: adapter.join(project.dir, known),
      schemaId: schema.id,
    });
  }

  const aimed: AimedRun = { ...run, known };

  return disk !== null && entry === undefined
    ? saveIntoFree(save, aimed, disk)
    : saveIntoKnown(save, aimed, { before, hasEntry: entry !== undefined });
}

/** The entry is gone from `project.json`: into its previous file while that is free, else under the next name. */
async function saveIntoFree(
  save: SchemaSave,
  run: AimedRun,
  disk: Project['manifest'],
): Promise<ProjectResult<Project>> {
  const free = await freeFileOf(save, disk, run.known);

  if (!free.ok) {
    return free;
  }

  save.lost = !free.value.own;
  const recordOnly = save.options?.onlyGone === true && !save.lost;

  // the entry may be back by the second read: the contracts follow then too
  return writeTarget(save, {
    ...run,
    file: free.value.file,
    absent: save.lost,
    recordOnly,
    seen: false,
  });
}

/** The entry is there, or there is no `project.json`: the file is asked whose it is before it is written. */
async function saveIntoKnown(
  save: SchemaSave,
  run: AimedRun,
  { before, hasEntry }: DiskAnswer,
): Promise<ProjectResult<Project>> {
  const { adapter, project, schema } = save;
  const { known } = run;
  const owner = await ownerOfCandidate({ adapter, dir: project.dir }, known, schema.id);

  if (!owner.ok) {
    return owner;
  }

  // with `project.json` unreadable that is the error told, and nothing is written for it either
  if (owner.value.kind === SCHEMA_OWNER.foreign) {
    if (!before.ok) {
      return before;
    }

    return fail({
      code: PROJECT_ERROR.schemaMismatch,
      path: adapter.join(project.dir, known),
      schemaId: owner.value.id,
    });
  }

  const absent = owner.value.kind === SCHEMA_OWNER.absent;
  let recordOnly = false;

  if (save.options?.onlyGone && owner.value.kind === SCHEMA_OWNER.own) {
    save.kept = true;

    if (!before.ok) {
      return before;
    }

    if (before.value !== null) {
      return ok(project);
    }

    // without `project.json` the entry is missing too
    recordOnly = true;
  }

  return writeTarget(save, { ...run, file: known, absent, recordOnly, seen: hasEntry });
}

// not when a run of this save wrote the file that is left
function sheetSign(save: SchemaSave): Pick<WriteSigns, 'sheetKept'> {
  return save.kept && !save.wrote ? { sheetKept: true } : {};
}

function passedAnswer(save: SchemaSave, saved: ProjectSuccess<Project>): ProjectResult<Project> {
  const answer: ProjectSuccess<Project> = { ...saved, ...sheetSign(save) };

  if (save.lost) {
    answer.lost = true;
  }

  if (save.filled) {
    answer.restored = [...new Set([...(saved.restored ?? []), save.schema.id])];
  }

  return answer;
}

function failedAnswer(save: SchemaSave, error: ProjectError): ProjectResult<Project> {
  const { schema, wrote, movedAway, lost, filled } = save;
  // in a folder of another project no schema counts as lost
  const elsewhere = error.code === PROJECT_ERROR.projectMismatch;

  const failure: ProjectError = { ...error, ...sheetSign(save) };

  if (wrote) {
    failure.schemaWritten = true;
  }

  if (movedAway) {
    failure.schemaMoved = true;
  }

  if ((lost || filled) && !elsewhere) {
    failure.schemaLost = true;
  }

  // removed from the project, not only its file erased: named beside the others that are lost (SSD-835)
  if (lost && !elsewhere) {
    failure.gone = [...new Set([...(error.gone ?? []), schema.id])];
  }

  return fail(failure);
}
