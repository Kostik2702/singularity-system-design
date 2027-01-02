import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type {
  PendingSchemaWrite,
  SchemaWriteRequest,
} from '@/common/types/features/editor/session/pending-schema-write';
import type { SheetAsideNotice } from '@/common/types/features/editor/screen/screen-notices';
import type { Project } from '@/common/types/storage/projects/project';
import type { SheetCopy, SheetSaveResult } from '@/common/types/storage/projects/schema/sheet';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { saveSchema } from '@/storage/projects';
import { settleLost } from './lost-schemas';
import { SchemaWriteError } from './schema-write-error';
import { setState } from './session-context';

export function writeSchema(
  context: SessionContext,
  { schema, memory, shouldWriteOnlyMissing }: SchemaWriteRequest,
) {
  const write: PendingSchemaWrite = {
    schema,
    memory,
    name: schema.name,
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
  write.name = named.name;

  // The knowledge is taken now, not when the write was queued
  return saveSchema({ adapter: context.storage, project: current }, named, {
    ...options,
    known: write.memory.known,
  });
}

function answerWriter(context: SessionContext, write: PendingSchemaWrite, result: SheetSaveResult) {
  const { schema, isSilent, given } = write;

  // A refusal too: the sheet may have landed, and a copy made waits in what is known
  takeSheet(context, write, result.sheet);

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

function takeSheet(
  context: SessionContext,
  { memory, name }: PendingSchemaWrite,
  outcome: SheetSaveResult['sheet'],
): void {
  if (outcome === undefined) {
    return;
  }

  memory.known = outcome.known;

  if (outcome.copy !== undefined) {
    setState(context, { sheetAside: sheetAsideNotice(name, outcome.copy) });
  }
}

function sheetAsideNotice(name: string, { path, hasRepeatedKey }: SheetCopy): SheetAsideNotice {
  const notice: SheetAsideNotice = { kind: NOTICE_KIND.sheetAside, name, path };

  if (hasRepeatedKey) {
    notice.hasRepeatedKey = hasRepeatedKey;
  }

  return notice;
}

function noteFound(context: SessionContext, schemaId: string): void {
  const removed = new Set(context.state.removed);

  removed.delete(schemaId);
  setState(context, { removed });
  settleLost(context, removed);
}
