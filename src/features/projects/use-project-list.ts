import { useEffect, useState } from 'react';
import type {
  ProjectListState,
  ProjectListHandle,
} from '../../common/types/features/projects/project-list';
import { LOAD_STATUS } from '../../common/constants/features/load-status';
import { listProjects } from '../../storage/projects';
import { useAppContext } from '../app-context';

/** The projects of the current folder; `reload()` reads the folder again. */
export function useProjectList(): ProjectListHandle {
  const { storage, projectsRoot } = useAppContext();
  const [list, setList] = useState<ProjectListState>({ status: LOAD_STATUS.loading });
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let current = true;

    void listProjects(storage, projectsRoot).then((result) => {
      if (!current) {
        return;
      }

      setList(
        result.ok
          ? { status: LOAD_STATUS.ready, listings: result.value }
          : { status: LOAD_STATUS.failed, error: result.error },
      );
    });

    return () => {
      current = false;
    };
  }, [storage, projectsRoot, reloads]);

  return { list, reload: () => setReloads((n) => n + 1) };
}
