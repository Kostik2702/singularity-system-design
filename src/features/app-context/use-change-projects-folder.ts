import { useState } from 'react';
import { useAppContext } from './index';

export interface ChangeProjectsFolder {
  /**
   * Asks for a folder and saves it as the projects folder. Nothing happens when the picker is cancelled
   * or the same folder is picked. Resolves to `true` when the write of the new folder failed (the
   * value stays applied, see `AppContextValue.updateSettings`).
   */
  change(): Promise<boolean>;
  /** The last `change()` failed to save the folder; cleared when the next one starts. */
  failed: boolean;
}

export function useChangeProjectsFolder(): ChangeProjectsFolder {
  const { platform, projectsRoot, updateSettings } = useAppContext();
  const [failed, setFailed] = useState(false);

  const change = async (): Promise<boolean> => {
    setFailed(false);
    const picked = await platform.pickDirectory();

    if (picked === null || picked === projectsRoot) {
      return false;
    }

    const saved = await updateSettings({ projectsRoot: picked });

    if (!saved.ok) {
      setFailed(true);
    }

    return !saved.ok;
  };

  return { change, failed };
}
