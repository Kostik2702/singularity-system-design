import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { StorageAdapter } from '../../../storage/adapter';
import type { Project } from '../../../storage/projects';
import {
  createProjectSession,
  type ProjectSessionCommands,
  type ProjectSessionState,
  type Session,
} from './project-session';

export type { Session };

export type EditorSession = ProjectSessionState & ProjectSessionCommands;

interface Options {
  storage: StorageAdapter;
  initial: Project;
  /** Read at the moment of every decision of the autosave. */
  getAutosave: () => boolean;
  onLeave: () => void;
}

/**
 * Holds the project and the open schema: the React side of `createProjectSession`. The controller is made
 * once per mount, from the `storage` and `initial` of the first render; `getAutosave` and `onLeave` are
 * read as they are at the moment of the call.
 */
export function useEditorSession({
  storage,
  initial,
  getAutosave,
  onLeave,
}: Options): EditorSession {
  const [controller] = useState(() =>
    createProjectSession({ storage, initial, getAutosave, onLeave }),
  );

  useEffect(() => {
    controller.setCallbacks({ getAutosave, onLeave });
  });

  useEffect(() => {
    controller.start();

    return () => controller.dispose();
  }, [controller]);

  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  return useMemo(
    () => ({
      ...state,
      report: controller.report,
      select: controller.select,
      create: controller.create,
      rename: controller.rename,
      remove: controller.remove,
      leave: controller.leave,
      holdFirst: controller.holdFirst,
      holdOpen: controller.holdOpen,
      addLater: controller.addLater,
      takesLater: controller.takesLater,
      takeLater: controller.takeLater,
      takeReturned: controller.takeReturned,
      hush: controller.hush,
      saveLost: controller.saveLost,
      answerLeave: controller.answerLeave,
      unsavedWork: controller.unsavedWork,
    }),
    [state, controller],
  );
}
