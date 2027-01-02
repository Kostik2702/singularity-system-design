import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { MovedFileRefusal } from '@/common/types/storage/projects/manifest';
import type {
  Project,
  ProjectError,
  ProjectResult,
  ProjectSuccess,
  SaveSchemaOptions,
  WriteSigns,
} from '@/common/types/storage/projects/project';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import type {
  AimedRun,
  DiskAnswer,
  SaveRun,
  SchemaSave,
} from '@/common/types/storage/projects/schema/save-schema';
import type { SheetSaveResult } from '@/common/types/storage/projects/schema/sheet';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import { readCandidate } from '@/storage/projects/contracts/sweep';
import { readManifestOnDisk } from '@/storage/projects/manifest/manifest';
import { fail, ok } from '@/storage/projects/result';
import { freeFileOf, writeTarget } from './save-schema-write';
import { onSchemaFile } from './schema-file';
import { isSchemaPath, locate } from './schema-path';
import { markNewerSheet, refusalOfSheetFile } from './sheet-refusal';
import { sheetOutcome } from './sheet-write';

/**
 * The schema file first, then `project.json`. A failure of the second rolls nothing back: the
 * user's data wins, and the file is the truth for the name. `isSchemaWritten` marks such an error.
 * See docs/code/storage.md
 */
export async function saveSchema(
  { adapter, project }: ProjectInStorage,
  schema: SchemaFile,
  options?: SaveSchemaOptions,
): Promise<SheetSaveResult> {
  const save: SchemaSave = {
    adapter,
    project,
    schema,
    options,
    hasWritten: false,
    isMovedAway: false,
    isLost: false,
    isFilled: false,
    isKept: false,
    watch: options?.known ? { known: options.known, copies: [], sent: null, isLaid: false } : null,
  };
  const saved = await onSchemaFile({ adapter, dir: project.dir }, schema.id, (moved) =>
    runSchemaSave(save, moved),
  );

  const answer = saved.ok ? passedAnswer(save, saved) : failedAnswer(save, saved.error);

  return withSheet(save, answer);
}

function withSheet({ watch, isMovedAway }: SchemaSave, answer: ProjectResult<Project>) {
  if (watch === null) {
    return answer;
  }

  return { ...answer, sheet: sheetOutcome(watch, !answer.ok && isMovedAway) };
}

async function runSchemaSave(
  save: SchemaSave,
  moved: MovedFileRefusal,
): Promise<ProjectResult<Project>> {
  const { adapter, project, schema } = save;

  save.isLost = false;
  save.isFilled = false;
  save.isKept = false;

  // A sheet the earlier run laid says nothing of the file this run finds
  if (save.watch) {
    save.watch.isLaid = false;
  }

  const located = locate(adapter, project, schema.id);

  if (!located.ok) {
    return located;
  }

  const { index, entry } = located.value;

  // A project.json of a newer format means a project of a newer app: its schema files are not written either.
  // Any other unreadable one still gets the schema (the user's data wins), see below.
  // Nor is anything written into a folder that holds another project: no schema of this one is lost there.
  const before = await readManifestOnDisk(adapter, project.dir, project.manifest.id);

  if (!before.ok && isSchemaFileRefusal(before.error)) {
    return before;
  }

  return aimSave(save, { index, entry, moved }, before);
}

function isSchemaFileRefusal(error: ProjectError): boolean {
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
  const entry = disk?.schemas.find((candidate) => candidate.id === schema.id);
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
    return markNewerSheet(free);
  }

  save.isLost = !free.value.isOwn;
  const isRecordOnly = save.options?.shouldWriteOnlyMissing === true && !save.isLost;

  // The entry may be back by the second read: the contracts follow then too
  return writeTarget(save, {
    ...run,
    file: free.value.file,
    isAbsent: save.isLost,
    isRecordOnly,
    lying: free.value.lying,
    hasSeenEntry: false,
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
  const found = await readCandidate({ adapter, dir: project.dir }, known, schema.id);

  if (!found.ok) {
    return markNewerSheet(found);
  }

  const { owner, bytes } = found.value;
  const refusal = refusalOfSheetFile(owner, adapter.join(project.dir, known));

  // With `project.json` unreadable that is the error told, and nothing is written for it either
  if (refusal !== null) {
    return before.ok ? fail(refusal) : fail({ ...before.error, foreignAt: DOC_PART.schema });
  }

  const isAbsent = owner.kind === SCHEMA_OWNER.absent;
  let isRecordOnly = false;

  if (save.options?.shouldWriteOnlyMissing && owner.kind === SCHEMA_OWNER.own) {
    save.isKept = true;

    if (!before.ok) {
      return before;
    }

    if (before.value !== null) {
      return ok(project);
    }

    // Without `project.json` the entry is missing too
    isRecordOnly = true;
  }

  return writeTarget(save, {
    ...run,
    file: known,
    isAbsent,
    isRecordOnly,
    lying: bytes,
    hasSeenEntry: hasEntry,
  });
}

// Not when a run of this save wrote the file that is left
function sheetSign(save: SchemaSave): Pick<WriteSigns, 'isSheetKept'> {
  return save.isKept && !save.hasWritten ? { isSheetKept: true } : {};
}

function passedAnswer(save: SchemaSave, saved: ProjectSuccess<Project>): ProjectResult<Project> {
  const answer: ProjectSuccess<Project> = { ...saved, ...sheetSign(save) };

  if (save.isLost) {
    answer.isLost = true;
  }

  if (save.isFilled) {
    answer.restored = [...new Set([...(saved.restored ?? []), save.schema.id])];
  }

  return answer;
}

function failedAnswer(save: SchemaSave, error: ProjectError): ProjectResult<Project> {
  const { schema, hasWritten, isMovedAway, isLost, isFilled } = save;
  // In a folder of another project no schema counts as lost
  const isElsewhere = error.code === PROJECT_ERROR.projectMismatch;

  const failure: ProjectError = { ...error, ...sheetSign(save) };

  if (hasWritten) {
    failure.isSchemaWritten = true;
  }

  if (isMovedAway) {
    failure.hasSchemaMoved = true;
  }

  if ((isLost || isFilled) && !isElsewhere) {
    failure.isSchemaLost = true;
  }

  // Removed from the project, not only its file erased: named beside the others that are lost
  if (isLost && !isElsewhere) {
    failure.gone = [...new Set([...(error.gone ?? []), schema.id])];
  }

  return fail(failure);
}
