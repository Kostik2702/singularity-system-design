import { useCallback, useEffect, useState } from 'react';
import type { EditorSession } from '@/common/types/features/editor/editor-session';
import type { Session } from '@/common/types/features/editor/project-session';
import { somethingBegun } from '@/features/editor/screen/project-session';

/** Whether "Export" was pressed and its window is still wanted. */
export function useExportWish(session: Session | null, model: EditorSession) {
  const { holdOpen } = model;
  const [isExportOpen, setExportOpen] = useState(false);
  const onExportOpen = useCallback((isOpen: boolean) => {
    // "Export" begins something: a way out of the project chosen before it is off (SSD-949)
    if (isOpen) {
      somethingBegun();
    }

    setExportOpen(isOpen);
  }, []);
  // "Export" was pressed while another schema was on its way: it is of that one, and of none that did not come
  const [isExportWaiting, setExportWaiting] = useState(false);

  if (model.switching) {
    if (isExportOpen && !isExportWaiting) {
      setExportWaiting(true);
    }
  } else if (isExportWaiting) {
    setExportWaiting(false);

    if (model.missed) {
      onExportOpen(false);
    }
  }

  if (isExportOpen && session === null) {
    onExportOpen(false);
  }

  // from the press, the loading of the window and its failure included (SSD-905)
  useEffect(() => (isExportOpen ? holdOpen?.() : undefined), [isExportOpen, holdOpen]);

  return { isExportOpen, onExportOpen };
}
