// The project session of the stand, with every question and every bar the user was shown, in order.
import { vi } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { createProjectSession } from '@/features/editor/screen/project-session';
import type { ScriptedStorage } from '@/storage/testing/scripted-storage';

export function watchedSession(
  storage: ScriptedStorage,
  project: Project,
  setting: { autosave: boolean },
) {
  const events: string[] = [];
  const onLeave = vi.fn(() => {
    events.push(`left at ${storage.log.length}`);
  });
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => setting.autosave,
    onLeave,
  });
  const questions: { name: string; error: Error | null; hasHalfSavedLink?: boolean }[] = [];
  const notices: string[] = [];
  let last = session.getSnapshot();

  session.subscribe(() => {
    const now = session.getSnapshot();

    if (now.leaveQuestion !== null && last.leaveQuestion === null) {
      questions.push(now.leaveQuestion);
    }

    if (now.notice !== null && now.notice !== last.notice) {
      notices.push(now.notice.kind);
    }

    last = now;
  });

  return { session, events, onLeave, questions, notices };
}

export type ProjectSession = ReturnType<typeof createProjectSession>;
