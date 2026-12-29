import type { SessionContext } from '../../../../common/types/features/editor/session-context';
import type {
  CleanedSchema,
  FirstTurn,
  SchemaOpening,
} from '../../../../common/types/features/editor/schema-opening';
import type { SchemaFile } from '../../../../common/types/model/schema/schema';
import type {
  OrphanLayoutNote,
  ProjectError,
  ProjectSuccess,
} from '../../../../common/types/storage/project';
import { NOTICE_KIND } from '../../../../common/constants/features/notice-kind';
import { dropNoteEdges } from '../../../../model';
import { loadSchema } from '../../../../storage/projects';
import { learnRefusal } from '../lost-schemas';
import { isHeldOnHeader, pointerReleased } from '../pointer';
import { setState } from '../session-context';
import { makeSession } from './make-session';
import { install } from './replace';

export function openFirst(context: SessionContext): void {
  const { firstId } = context;

  if (firstId === undefined) {
    return;
  }

  // a failed read ends the wait here; an opened schema has ended it in `install`
  void openFirstSchema(context, { id: firstId, isFirst: true }).then(() =>
    setState(context, { loading: false }),
  );
}

/** Replaces the open schema with `opening.id`; false: the open one stays. */
export async function open(context: SessionContext, opening: SchemaOpening): Promise<boolean> {
  const { id, canReplace } = opening;
  const result = await loadSchema(context.storage, context.queue.project(), id);

  if (!result.ok) {
    learnRefusal(context, result);
    tellLoadFailure(context, opening, result.error);

    return false;
  }

  const cleaned = cleanSchema(result);

  // the header is built anew with the next schema: not under a button pressed there, or its click is lost
  do {
    if (isHeldOnHeader()) {
      await pointerReleased({ isAny: true });
    }

    // after that wait: the click of the press may have asked for a save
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

/** The read of the first schema: nothing of it is under a button of the header or asks whether it may come. */
async function openFirstSchema(context: SessionContext, opening: SchemaOpening): Promise<void> {
  const { operations, firstHold } = context;
  const result = await loadSchema(context.storage, context.queue.project(), opening.id);

  if (!result.ok) {
    learnRefusal(context, result);
  }

  // after the running operation and the way out postponed behind it (SSD-382: not under a pressed pointer),
  // and after whoever holds it back (not in `operations.running`: a way out and `flush` do not wait for a field).
  // A failed read rebuilds nothing: it is told without that last wait.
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

/** Something else was started or held back while the first schema waited: it waits again. */
function isTurnTaken(
  { operations, firstHold }: SessionContext,
  turn: FirstTurn,
  isRead: boolean,
): boolean {
  return operations.running !== turn.running || (isRead && firstHold.unheld !== turn.freed);
}

function isFirstAwaited(context: SessionContext): boolean {
  return context.state.loading && !context.sessions.departed;
}

function tellLoadFailure(
  context: SessionContext,
  { id, isFirst, isQuiet }: SchemaOpening,
  error: ProjectError,
): void {
  if (isQuiet && error.removed) {
    return;
  }

  // the notice of a failed action of the user stays in front of them
  if (isFirst && context.state.notice !== null) {
    return;
  }

  const listed = context.queue.project().manifest.schemas.find((schema) => schema.id === id);

  setState(context, { notice: { kind: NOTICE_KIND.load, name: listed?.name ?? id, error } });
}

// An old file edited by hand may hold an edge at a note. The cleaned schema is the opened state, not
// an edit: no history entry, no dirty flag; the file is rewritten by the next ordinary save.
function cleanSchema(result: ProjectSuccess<SchemaFile> & OrphanLayoutNote): CleanedSchema {
  const { schema, removed } = dropNoteEdges(result.value);
  const orphanLayout = result.orphanLayout ?? 0;

  return { schema, opened: { noteEdgesDropped: removed, orphanLayout } };
}

function installCleaned(context: SessionContext, { schema, opened }: CleanedSchema): void {
  install(context, makeSession(context, schema, opened));
}
