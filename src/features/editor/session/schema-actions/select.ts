import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import {
  isStillHeading,
  skipDeleted,
  stopAwaiting,
} from '@/features/editor/session/awaited-schema';
import { depart } from '@/features/editor/session/departure';
import { open, waitForSave } from '@/features/editor/session/open-session';
import { somethingBegun } from '@/features/editor/session/pointer';
import { isCountedOpen } from '@/features/editor/session/session-context';

export function select(context: SessionContext, id: string): void {
  const { awaited, operations } = context;

  if (skipDeleted(context, id)) {
    return;
  }

  if (operations.isFollowing && id === awaited.heading) {
    return;
  }

  // A running create replaces the open schema: a click on the open one is a way out then, taken at
  // the end. The awaited first schema counts as open: a second read is not started.
  if (isCountedOpen(context, id) && !operations.isFollowing) {
    return;
  }

  // A schema chosen is something begun: "to the projects" pressed before it is off
  somethingBegun();
  // The old schema is gone from the editor after the switch: whatever must be saved is decided
  // first
  void depart(context, (isDiscarding) => openChosen(context, id, isDiscarding), {
    again: () => select(context, id),
    to: id,
  });
}

async function openChosen(
  context: SessionContext,
  id: string,
  isDiscarding: boolean,
): Promise<void> {
  const { awaited } = context;

  // Asked again: it can be deleted while the question of the unsaved changes is open
  if (skipDeleted(context, id)) {
    return;
  }

  const isOpened = await open(context, {
    id,
    canReplace: () => waitForSave(context, isDiscarding),
  });

  // Not on its way any more, opened or not: it may be chosen again while the queue goes on
  awaited.beingOpened = null;

  // Not over a third one chosen meanwhile
  if (isStillHeading(context, id)) {
    awaited.heading = null;

    if (!isOpened) {
      stopAwaiting(context);
    }
  }
}
