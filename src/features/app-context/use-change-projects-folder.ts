import { useState } from 'react';
import type { ChangeProjectsFolder } from '../../common/types/features/app-context/change-projects-folder';
import { useAppContext } from './index';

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
