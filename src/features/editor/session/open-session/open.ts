import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type {
  CleanedSchema,
  FirstTurn,
  SchemaOpening,
} from '@/common/types/features/editor/session/schema-opening';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type {
  OrphanLayoutNote,
  ProjectError,
  ProjectSuccess,
} from '@/common/types/storage/projects/project';
import type { KnownSheetNote } from '@/common/types/storage/projects/schema/sheet';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { dropNoteEdges } from '@/model';
import { loadSchema } from '@/storage/projects';
import { learnRefusal } from '@/features/editor/session/lost-schemas';
import { isHeldOnHeader, pointerReleased } from '@/features/editor/session/pointer';
import { setState } from '@/features/editor/session/session-context';
import { makeSession } from './make-session';
import { install } from './replace';

export function openFirst(context: SessionContext): void {
  const { firstId } = context;

  if (firstId === undefined) {
    return;
  }

  // A failed read ends the wait here; an opened schema has ended it in `install`
  void openFirstSchema(context, { id: firstId, isFirst: true }).then(() =>
    setState(context, { isLoading: false }),
  );
}

/** `false`: the open one stays. */
export async function open(context: SessionContext, opening: SchemaOpening): Promise<boolean> {
  const { id, canReplace } = opening;
  const result = await loadSchema(context.storage, context.queue.project(), id);

  if (!result.ok) {
    learnRefusal(context, result);
    tellLoadFailure(context, opening, result.error);

    return false;
  }

  const cleaned = cleanSchema(result);

  // The header is built anew with the next schema: not under a button pressed there, or its click
  // is lost
  do {
    if (isHeldOnHeader()) {
      await pointerReleased({ isAny: true });
    }

    // After that wait: the click of the press may have asked for a save
    if (canReplace !== undefined) {
      const isReady = await canReplace();

      if (!isReady) {
        return false;
      }
    }
  } while (isHeldOnHeader());

  installCleaned(context, cleaned);

  return true;
}

/** Nothing of this read is under a button of the header or asks whether it may come. */
async function openFirstSchema(context: SessionContext, opening: SchemaOpening): Promise<void> {
  const { operations, firstHold } = context;
  const result = await loadSchema(context.storage, context.queue.project(), opening.id);

  if (!result.ok) {
    learnRefusal(context, result);
  }

  // Waits for the running operation, the postponed way out (not under a pressed pointer) and
  // whoever holds it back, who is not in `operations.running`. A failed read rebuilds nothing.
  let turn: FirstTurn;

  do {
    turn = { running: operations.running, freed: null };
    await turn.running;
    turn.freed = result.ok ? firstHold.unheld : null;

    if (turn.freed !== null) {
      await turn.freed;
    }
  } while (isTurnTaken(context, turn, result.ok));

  if (!isFirstAwaited(context)) {
    return;
  }

  if (!result.ok) {
    tellLoadFailure(context, opening, result.error);

    return;
  }

  installCleaned(context, cleanSchema(result));
}

function isTurnTaken(
  { operations, firstHold }: SessionContext,
  turn: FirstTurn,
  isRead: boolean,
): boolean {
  return operations.running !== turn.running || (isRead && firstHold.unheld !== turn.freed);
}

function isFirstAwaited(context: SessionContext): boolean {
  return context.state.isLoading && !context.sessions.hasDeparted;
}

function tellLoadFailure(
  context: SessionContext,
  { id, isFirst, isQuiet }: SchemaOpening,
  error: ProjectError,
): void {
  if (isQuiet && error.isRemoved) {
    return;
  }

  // The notice of a failed action of the user stays in front of them
  if (isFirst && context.state.notice !== null) {
    return;
  }

  const listed = context.queue.project().manifest.schemas.find((schema) => schema.id === id);

  setState(context, { notice: { kind: NOTICE_KIND.load, name: listed?.name ?? id, error } });
}

// An old file edited by hand may hold an edge at a note. The cleaned schema is the opened state,
// not an edit: no history, no dirty flag; the next ordinary save rewrites the file.
function cleanSchema(
  result: ProjectSuccess<SchemaFile> & OrphanLayoutNote & KnownSheetNote,
): CleanedSchema {
  const { schema, removed } = dropNoteEdges(result.value);
  const orphanLayout = result.orphanLayout ?? 0;

  // The text on disk is what is known, not the cleaned document
  return { schema, opened: { noteEdgesDropped: removed, orphanLayout }, sheet: result.sheet };
}

function installCleaned(context: SessionContext, { schema, opened, sheet }: CleanedSchema): void {
  install(context, makeSession(context, schema, { opened, sheet }));
}
