// The guard of the window over the unsaved work of the session.
import { vi } from 'vitest';
import { createCloseGuard } from '@/app/close-guard';
import type { ProjectSession } from './session';

type Guard = ReturnType<typeof createCloseGuard>;

/** A press of the close button, and what has become of it. */
function closeRequest(guard: Guard) {
  const seen = { settled: false, prevented: false };

  void guard
    .onCloseRequest({
      preventDefault: () => {
        seen.prevented = true;
      },
    } as never)
    .then(() => {
      seen.settled = true;
    });

  return {
    get state() {
      if (!seen.settled) {
        return 'deciding';
      }

      if (seen.prevented) {
        return 'stays';
      }

      return 'closed';
    },
  };
}

export function guardedWindow(session: ProjectSession, setting: { autosave: boolean }) {
  const guard = createCloseGuard({
    getWork: () => session.unsavedWork,
    isAutosaveOn: () => setting.autosave,
  });
  // Every question of the window, in order; a question that only changes its text is one
  const windowAsked: string[] = [];
  let shown: string | null = null;

  guard.subscribe(() => {
    const { open, kind } = guard.getState();
    const now = open ? (kind ?? 'unsaved') : null;

    if (now !== null && now !== shown) {
      windowAsked.push(now);
    }

    shown = now;
  });

  return {
    guard,
    windowAsked,
    closeWindow: () => closeRequest(guard),
    window: () => {
      const { open, kind } = guard.getState();

      return open ? (kind ?? 'unsaved') : null;
    },
    unload: () => {
      const event = { preventDefault: vi.fn(), returnValue: undefined };

      guard.onBeforeUnload(event as never);

      return event.preventDefault.mock.calls.length > 0;
    },
  };
}
