import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import { trackProjectWrite } from '@/storage/projects';
import { depart } from '@/features/editor/session/departure';
import { countBegun } from '@/features/editor/session/pointer';

/** `at`: the count of what was begun when "to the projects" was pressed. */
export function leaveAt(context: SessionContext, at: number): void {
  const { sessions } = context;
  /** Something begun since then keeps the user here. */
  const isCalledOff = () => countBegun() !== at;

  void depart(
    context,
    (isDiscarding) => {
      if (isCalledOff()) {
        return;
      }

      const current = context.state.session;

      if (isDiscarding && current !== null) {
        sessions.discarded.add(current.key);
      }

      // The way out is decided. A failed save returned before and left the screen editable.
      sessions.isFrozen = true;
      sessions.hasDeparted = true;
      context.callbacks.onLeave();
    },
    { again: () => leaveAt(context, at), isCalledOff },
  );
}

export function dispose(context: SessionContext): void {
  const { storage, queue, operations } = context;

  // The write is detached below: nothing can take the reversal, and the window must not wait for it
  context.reversal.drop();
  // Nothing confirmed starts after the screen: the project may be open again by then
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

  // The storage is told of the whole final save in this task, so a reopened project waits for it.
  // Never `operations.running`: its `loadSchema` waits for these writes and would not end.
  trackProjectWrite(storage, queue.project().dir, closing);

  void closing.then((result) => {
    if (!result.ok) {
      console.error('The final save of the schema failed', result.error);
    }
  });
}
