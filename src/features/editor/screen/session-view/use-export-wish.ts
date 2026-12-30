import { useCallback, useEffect, useState } from 'react';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';
import type { Session } from '@/common/types/features/editor/session/project-session';
import { somethingBegun } from '@/features/editor/screen/project-session';

export function useExportWish(session: Session | null, model: EditorSession) {
  const { holdOpen } = model;
  const [isExportOpen, setExportOpen] = useState(false);
  const onExportOpen = useCallback((isOpen: boolean) => {
    // "Export" begins something: a way out of the project chosen before it is off
    if (isOpen) {
      somethingBegun();
    }

    setExportOpen(isOpen);
  }, []);
  // "Export" pressed while another schema was on its way is of that one, and of none that did not
  // come
  const [isExportWaiting, setExportWaiting] = useState(false);

  if (model.isSwitching) {
    if (isExportOpen && !isExportWaiting) {
      setExportWaiting(true);
    }
  } else if (isExportWaiting) {
    setExportWaiting(false);

    if (model.isMissed) {
      onExportOpen(false);
    }
  }

  if (isExportOpen && session === null) {
    onExportOpen(false);
  }

  // From the press, the loading of the window and its failure included
  useEffect(() => (isExportOpen ? holdOpen?.() : undefined), [isExportOpen, holdOpen]);

  return { isExportOpen, onExportOpen };
}
