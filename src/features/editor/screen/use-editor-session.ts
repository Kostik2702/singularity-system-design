import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';
import type { ProjectSessionOptions } from '@/common/types/features/editor/session/project-session';
import { createProjectSession } from './project-session';

/**
 * The controller takes `storage` and `initial` of the first render only; `isAutosaveOn` and
 * `onLeave` are read at the moment of the call.
 */
export function useEditorSession({
  storage,
  initial,
  isAutosaveOn,
  onLeave,
}: ProjectSessionOptions): EditorSession {
  const [controller] = useState(() =>
    createProjectSession({ storage, initial, isAutosaveOn, onLeave }),
  );

  useEffect(() => {
    controller.setCallbacks({ isAutosaveOn, onLeave });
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
      closeSheetAside: controller.closeSheetAside,
      select: controller.select,
      create: controller.create,
      rename: controller.rename,
      remove: controller.remove,
      leave: controller.leave,
      holdFirst: controller.holdFirst,
      holdOpen: controller.holdOpen,
      addLater: controller.addLater,
      canTakeLater: controller.canTakeLater,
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
