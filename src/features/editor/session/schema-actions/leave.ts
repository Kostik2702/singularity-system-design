import type { SessionContext } from '@/common/types/features/editor/session-context';
import { trackProjectWrite } from '@/storage/projects';
import { depart } from '@/features/editor/session/departure';
import { countBegun } from '@/features/editor/session/pointer';

/** `at`: the count of what was begun when "to the projects" was pressed. */
export function leaveAt(context: SessionContext, at: number): void {
  const { sessions } = context;
  /** Something was begun since "to the projects" was pressed: the user stays (FR-10). */
  const off = () => countBegun() !== at;

  void depart(
    context,
    (isDiscarding) => {
      if (off()) {
        return;
      }

      const current = context.state.session;

      if (isDiscarding && current !== null) {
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
