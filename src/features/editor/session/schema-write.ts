import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { PendingSchemaWrite } from '@/common/types/features/editor/session/pending-schema-write';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import { saveSchema } from '@/storage/projects';
import { settleLost } from './lost-schemas';
import { SchemaWriteError } from './schema-write-error';
import { setState } from './session-context';

export function writeSchema(
  context: SessionContext,
  schema: SchemaFile,
  shouldWriteOnlyMissing?: true,
) {
  const write: PendingSchemaWrite = {
    schema,
    options: { shouldWriteOnlyMissing },
    isSilent: false,
    given: null,
  };

  return context.queue
    .change(
      (current) => sendSchema(context, write, current),
      (value) => value,
    )
    .then((result) => answerWriter(context, write, result));
}

function sendSchema(context: SessionContext, write: PendingSchemaWrite, current: Project) {
  const { schema, options } = write;
  // A rename goes around the editor state, so the name in `project.json` is the current one.
  const entry = current.manifest.schemas.find((listed) => listed.id === schema.id);
  const named = entry === undefined ? schema : { ...schema, name: entry.name };

  // Read before the answer is taken in (`learn`), which forgets it
  write.isSilent = context.lost.savingId === schema.id;
  write.given = current;

  return saveSchema({ adapter: context.storage, project: current }, named, options);
}

function answerWriter(
  context: SessionContext,
  { schema, isSilent, given }: PendingSchemaWrite,
  result: ProjectResult<Project>,
) {
  // The writer reads the flags: the file is on disk (maybe not the one `project.json` names), the
  // next cycle repeats it with the stamp
  if (!result.ok) {
    // The sheet is on disk and only its record is not: the write that brings that returns the
    // schema
    if (result.error.isSchemaWritten && result.error.gone?.includes(schema.id)) {
      context.lost.unlisted.add(schema.id);
    }

    throw new SchemaWriteError(result.error);
  }

  const isSheetKept = result.isSheetKept === true;

  // Found on disk: nothing is written, and it is not lost
  if (result.value === given) {
    noteFound(context, schema.id);

    return { isSheetKept };
  }

  // Lost, and back with this very write
  if (result.isLost && !isSilent && !context.state.returned.includes(schema.id)) {
    setState(context, { returned: [...context.state.returned, schema.id] });
  }

  return {
    hasSchemaReturned: result.restored?.includes(schema.id) === true,
    isSheetKept,
  };
}

function noteFound(context: SessionContext, schemaId: string): void {
  const removed = new Set(context.state.removed);

  removed.delete(schemaId);
  setState(context, { removed });
  settleLost(context, removed);
}
