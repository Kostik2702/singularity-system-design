import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { SchemaOperationResult } from '@/common/types/features/editor/session/project-session';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ProjectResult } from '@/common/types/storage/projects/project';
import type { CreatedSheetResult, KnownSheet } from '@/common/types/storage/projects/schema/sheet';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { createSchema } from '@/storage/projects';
import { depart } from '@/features/editor/session/departure';
import { hand } from '@/features/editor/session/later-nodes';
import {
  bringContracts,
  install,
  makeSession,
  waitForSave,
} from '@/features/editor/session/open-session';
import { failOperation, outcome, shouldStay } from '@/features/editor/session/operations';
import {
  isHeldOnSheet,
  laterPressesReleased,
  pointer,
  pointerReleased,
  hasPressedSince,
} from '@/features/editor/session/pointer';
import { ProjectOpError } from '@/features/editor/screen/errors';

export async function create(
  context: SessionContext,
  name: string,
): Promise<SchemaOperationResult> {
  const { operations, later } = context;

  // Not ahead of what runs or was confirmed, also in a tick between two of them
  if (operations.isFollowing) {
    return { ok: false, error: null };
  }

  if (!context.state.isBusy) {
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
  const result: CreatedSheetResult = await queue.change(
    (current) => createSchema({ adapter: storage, project: current }, name),
    (value) => value.project,
  );

  // The new schema replaces the open one: not under a pressed pointer
  await operations.pointerHeld;
  await laterPressesReleased(operations.pressesAtCreate);

  if (!result.ok) {
    return failOperation(context, NOTICE_KIND.create, result.error);
  }

  // The one place that decides what is open after a creation, so where the kept palette types go.
  // With no new schema to open they are forgotten; an open one that stays takes them.
  let isFree = await bringContractsUnlessGivenUp(context, result, isDiscarding);

  if (isFree) {
    do {
      if (isUnderPress(context)) {
        await releaseOfPress(context);
      }

      // After that wait: the click of the press may have asked for a save
      isFree = isOpenKept(context);

      if (!isFree) {
        isFree = await waitForSave(context, isDiscarding);
      }
    } while (isFree && isUnderPress(context));
  }

  if (isFree) {
    installCreated(context, result.value.schema, result.sheet);
  }

  return { ok: true };
}

// A sheet refused by a foreign file cannot be written anyway: after "Don't save" it holds nothing
async function bringContractsUnlessGivenUp(
  context: SessionContext,
  result: ProjectResult<unknown>,
  isDiscarding: boolean,
): Promise<boolean> {
  // Asked before too: a write of the contracts may replace the reason
  const isForeignBefore = isSheetForeign(context);
  const isBrought = await bringContracts(context, result);

  const isRefused = isForeignBefore || isSheetForeign(context);

  return isBrought || (isDiscarding && isRefused);
}

/** Whether the standing refusal of the open schema is that of a foreign file in place of its sheet. */
function isSheetForeign(context: SessionContext): boolean {
  const error = context.state.session?.persistence.failure?.error;

  return error instanceof ProjectOpError && error.projectError.foreignAt === DOC_PART.schema;
}

/** An open schema that stays needs no wait. */
function isOpenKept(context: SessionContext): boolean {
  return shouldStay(context) || context.operations.isUnasked;
}

// The new one is to replace the open one, and a button is down: held on the sheet, however long ago
// it was pressed, or pressed meanwhile
function isUnderPress(context: SessionContext): boolean {
  return (
    !isOpenKept(context) && (isHeldOnSheet() || hasPressedSince(context.operations.pressesAtCreate))
  );
}

function releaseOfPress(context: SessionContext): Promise<void> {
  return isHeldOnSheet()
    ? pointerReleased({ isAny: true, isEndless: true })
    : laterPressesReleased(context.operations.pressesAtCreate);
}

function installCreated(context: SessionContext, schema: SchemaFile, sheet?: KnownSheet): void {
  if (!isOpenKept(context)) {
    install(context, makeSession(context, schema, { sheet }));
  }

  hand(context);
}
