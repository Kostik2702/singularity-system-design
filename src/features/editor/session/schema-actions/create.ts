import type { SessionContext } from '@/common/types/features/editor/session-context';
import type { SchemaOperationResult } from '@/common/types/features/editor/project-session';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { NOTICE_KIND } from '@/common/constants/features/notice-kind';
import { createSchema } from '@/storage/projects';
import { depart } from '@/features/editor/session/departure';
import { hand } from '@/features/editor/session/later-nodes';
import {
  bringContracts,
  install,
  makeSession,
  waitForSave,
} from '@/features/editor/session/open-session';
import { failOperation, outcome, stays } from '@/features/editor/session/operations';
import {
  isHeldOnSheet,
  laterPressesReleased,
  pointer,
  pointerReleased,
  pressedSince,
} from '@/features/editor/session/pointer';

export async function create(
  context: SessionContext,
  name: string,
): Promise<SchemaOperationResult> {
  const { operations, later } = context;

  // not ahead of what runs or was confirmed, also in a tick between two of them (SSD-905)
  if (operations.following) {
    return { ok: false, error: null };
  }

  if (!context.state.busy) {
    later.waiting = [];
    operations.pressesAtCreate = pointer.presses;
  }

  return outcome(
    await depart<SchemaOperationResult>(
      context,
      (isDiscarding) => runCreation(context, name, isDiscarding),
      { postpones: NOTICE_KIND.create },
    ),
  );
}

async function runCreation(
  context: SessionContext,
  name: string,
  isDiscarding: boolean,
): Promise<SchemaOperationResult> {
  const { storage, queue, operations } = context;
  const result = await queue.change(
    (current) => createSchema(storage, current, name),
    (value) => value.project,
  );

  // the new schema replaces the open one: not under a pressed pointer
  await operations.pointerHeld;
  await laterPressesReleased(operations.pressesAtCreate);

  if (!result.ok) {
    return failOperation(context, NOTICE_KIND.create, result.error);
  }

  // The one place that decides what is open after a creation, and so where the kept types of the palette
  // go. No new schema to open (a failure above, or the contracts of the open one not written: they are
  // only in memory): they are handed to nobody and forgotten (SSD-878). An open one that stays anyway takes
  // them, whatever its write said.
  let isFree = await bringContracts(context, result);

  if (isFree) {
    do {
      if (isUnderPress(context)) {
        await releaseOfPress(context);
      }

      // after that wait: the click of the press may have asked for a save
      isFree = isOpenKept(context);

      if (!isFree) {
        isFree = await waitForSave(context, isDiscarding);
      }
    } while (isFree && isUnderPress(context));
  }

  if (isFree) {
    installCreated(context, result.value.schema);
  }

  return { ok: true };
}

/** The open schema stays after the creation, so there is nothing of it to wait for. */
function isOpenKept(context: SessionContext): boolean {
  return stays(context) || context.operations.unasked;
}

// the new one is to replace the open one, and a button is down: held on the sheet, however long ago
// it was pressed (SSD-958), or pressed meanwhile
function isUnderPress(context: SessionContext): boolean {
  return (
    !isOpenKept(context) && (isHeldOnSheet() || pressedSince(context.operations.pressesAtCreate))
  );
}

function releaseOfPress(context: SessionContext): Promise<void> {
  return isHeldOnSheet()
    ? pointerReleased({ isAny: true, isEndless: true })
    : laterPressesReleased(context.operations.pressesAtCreate);
}

function installCreated(context: SessionContext, schema: SchemaFile): void {
  if (!isOpenKept(context)) {
    install(context, makeSession(context, schema));
  }

  hand(context);
}
