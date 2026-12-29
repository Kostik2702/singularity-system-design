import type { SessionContext } from '../../../common/types/features/editor/session-context';
import type { SchemaOperationResult } from '../../../common/types/features/editor/project-session';
import type { EditorNotice } from '../../../common/types/features/editor/screen-notices';
import { NOTICE_KIND } from '../../../common/constants/features/notice-kind';
import {
  createSchema,
  deleteSchema,
  renameSchema,
  trackProjectWrite,
} from '../../../storage/projects';
import { headFor, passedOver, stopAwaiting } from './awaited-schema';
import { depart } from './departure';
import { hand } from './later-nodes';
import { bringContracts, install, makeSession, open, saveEnded } from './open-session';
import { attempt, failOperation, inTurn, outcome, stays } from './operations';
import {
  countBegun,
  heldOnSheet,
  laterPressesReleased,
  pointer,
  pointerReleased,
  pressedSince,
  somethingBegun,
} from './pointer';
import { setState } from './session-context';

export function select(context: SessionContext, id: string): void {
  const { awaited, operations } = context;

  if (passedOver(context, id)) {
    return;
  }

  if (operations.following && id === awaited.heading) {
    return;
  }

  // A running create replaces the open schema: a click on the open one is a way out then, taken at the end.
  // The awaited first schema counts as open: it is being read, a second read is not started.
  const opening = context.state.loading && id === context.firstId;

  if ((context.state.session?.schemaId === id || opening) && !operations.following) {
    return;
  }

  // a schema chosen is something begun: "to the projects" pressed before it is off (FR-10)
  somethingBegun();
  // the old schema is gone from the editor after the switch: whatever must be saved is decided first
  void depart(
    context,
    async (discard) => {
      // asked again: it can be deleted while the question of the unsaved changes is open
      if (passedOver(context, id)) {
        return;
      }

      const opened = await open(context, id, false, false, () => saveEnded(context, discard));

      // not on its way any more, opened or not: it may be chosen again while the queue goes on
      awaited.beingOpened = null;

      // not over a third one chosen meanwhile
      if (awaited.heading === id || awaited.heading === null) {
        awaited.heading = null;

        if (!opened) {
          stopAwaiting(context);
        }
      }
    },
    { again: () => select(context, id), to: id },
  );
}

/** `at`: the count of what was begun when "to the projects" was pressed. */
export function leaveAt(context: SessionContext, at: number): void {
  const { sessions } = context;
  /** Something was begun since "to the projects" was pressed: the user stays (FR-10). */
  const off = () => countBegun() !== at;

  void depart(
    context,
    (discard) => {
      if (off()) {
        return;
      }

      const current = context.state.session;

      if (discard && current !== null) {
        sessions.discarded.add(current.key);
      }

      // The way out is decided. A failed save returned before and left the screen editable.
      sessions.frozen = true;
      sessions.departed = true;
      context.callbacks.onLeave();
    },
    { again: () => leaveAt(context, at), off },
  );
}

export function renameInTurn(
  context: SessionContext,
  id: string,
  name: string,
): Promise<SchemaOperationResult> {
  return inTurn(context, () => rename(context, id, name));
}

export function removeInTurn(context: SessionContext, id: string): Promise<SchemaOperationResult> {
  const { awaited } = context;

  // the deletion of the open one that waits its turn: the neighbour is on its way already
  if (context.operations.following && context.state.session?.schemaId === id) {
    headFor(context, () => context.state.session?.schemaId !== id);
  }

  const entry = { id };

  awaited.deleting.add(entry);
  const end = () => void awaited.deleting.delete(entry);
  const done = inTurn(context, () => remove(context, id, end));

  void done.then(end, end);

  return done;
}

export async function create(
  context: SessionContext,
  name: string,
): Promise<SchemaOperationResult> {
  const { storage, queue, operations, later } = context;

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
      async (discard) => {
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
        let free = await bringContracts(context, result);
        // the new one is to replace the open one, and a button is down: held on the sheet, however long ago
        // it was pressed (SSD-958), or pressed meanwhile
        const underPress = () =>
          !stays(context) &&
          !operations.unasked &&
          (heldOnSheet() || pressedSince(operations.pressesAtCreate));

        if (free) {
          do {
            if (underPress()) {
              await (heldOnSheet()
                ? pointerReleased(true, true)
                : laterPressesReleased(operations.pressesAtCreate));
            }

            // after that wait: the click of the press may have asked for a save
            free = stays(context) || operations.unasked || (await saveEnded(context, discard));
          } while (free && underPress());
        }

        if (free) {
          if (!stays(context) && !operations.unasked) {
            install(context, makeSession(context, result.value.schema));
          }

          hand(context);
        }

        return { ok: true };
      },
      { postpones: NOTICE_KIND.create },
    ),
  );
}

export function dispose(context: SessionContext): void {
  const { storage, queue, operations } = context;

  // the write is detached below: nothing can take the reversal, and the window must not wait for it
  context.reversal.drop();
  // nothing confirmed starts after the screen: the project may be open again by then (SSD-905)
  operations.postponed = null;
  operations.answeredLater = null;

  for (const step of operations.confirmed.splice(0)) {
    step(true);
  }

  const current = context.state.session;

  if (current === null) {
    return;
  }

  const closing = current.persistence.close();

  // The contracts reach the storage queue only after the schema is written, so the storage is told of the whole
  // final save in this very task: a project opened again right now waits for all of it (SSD-805). Never
  // `operations.running`: the `loadSchema` inside it waits for the writes told here, and the open would not end.
  trackProjectWrite(storage, queue.project().dir, closing);
  void closing.then((result) => {
    if (!result.ok) {
      console.error('The final save of the schema failed', result.error);
    }
  });
}

async function rename(
  context: SessionContext,
  id: string,
  name: string,
): Promise<SchemaOperationResult> {
  const { storage, queue } = context;

  if (!context.state.busy) {
    context.later.waiting = [];
  }

  return outcome(
    await attempt<SchemaOperationResult>(
      context,
      async () => {
        const result = await queue.change(
          (current) => renameSchema(storage, current, id, name),
          (value) => value,
        );

        if (!result.ok) {
          return failOperation(context, NOTICE_KIND.rename, result.error);
        }

        await bringContracts(context, result);

        return { ok: true };
      },
      NOTICE_KIND.rename,
    ),
  );
}

/** `end`: this deletion is over; told before its failure calls the choice off. */
async function remove(
  context: SessionContext,
  id: string,
  end: () => void,
): Promise<SchemaOperationResult> {
  const { storage, queue, awaited, firstId } = context;

  return outcome(
    await attempt<SchemaOperationResult>(
      context,
      async () => {
        if (awaited.deleted.has(id) && !queue.project().manifest.schemas.some((e) => e.id === id)) {
          return { ok: true };
        }

        // the awaited first schema counts as open here and below
        if (context.state.session?.schemaId === id || (context.state.loading && id === firstId)) {
          headFor(context, () => context.state.session?.schemaId !== id);
        }

        const before = context.state.project.manifest.schemas;
        const index = before.findIndex((e) => e.id === id);
        let kept: EditorNotice | null = null;
        const result = await queue.change(
          (current) =>
            deleteSchema(storage, current, id, {
              onKept: (file) => {
                kept = { kind: NOTICE_KIND.deletedFileKept, name: before[index]!.name, ...file };
              },
            }),
          (value) => value,
        );

        if (!result.ok) {
          end();

          return failOperation(context, NOTICE_KIND.delete, result.error);
        }

        awaited.deleted.add(id);

        // the message about a file kept for this one asks to give it back to a schema that is no more (G-16)
        if (
          context.state.notice?.kind === NOTICE_KIND.deletedFileKept &&
          context.state.notice.ownerId === id
        ) {
          setState(context, { notice: null });
        }

        // told last: the refusal of a neighbour, often the owner itself, must not take its place (G-10)
        const tellKept = (): SchemaOperationResult => {
          if (kept !== null) {
            setState(context, { notice: kept });
          }

          return { ok: true };
        };

        // the reversal of a deleted schema matters to nothing
        if (context.state.session?.schemaId === id) {
          context.reversal.drop();
        }

        await bringContracts(context, result);

        // the awaited first schema counts as open: its neighbour takes its place
        if (context.state.session?.schemaId !== id && !(context.state.loading && id === firstId)) {
          return tellKept();
        }

        // the next schema that is left, else the nearest previous one; a lost one is passed over (FR-14)
        const near = [...before.slice(index + 1), ...before.slice(0, index).reverse()];
        const left = new Set(context.state.project.manifest.schemas.map((e) => e.id));
        let opened = false;

        for (const next of new Set([...near.map((e) => e.id), ...left])) {
          if (!left.has(next) || context.state.removed.has(next)) {
            continue;
          }

          opened = await open(context, next, false, true);

          // any other failure is told, and nothing else is tried
          if (opened || !context.state.removed.has(next)) {
            break;
          }
        }

        if (!opened) {
          install(context, null);
        }

        return tellKept();
      },
      undefined,
      // deleting the open one takes what is in hand with it: the sheet closes at once
      context.state.session?.schemaId !== id && !(context.state.loading && id === firstId),
    ),
  );
}
