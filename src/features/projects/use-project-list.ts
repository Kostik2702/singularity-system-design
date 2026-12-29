import { useEffect, useState } from 'react';
import { listProjects } from '../../storage/projects';
import type { ProjectError, ProjectListing } from '../../storage/projects';
import { useAppContext } from '../app-context';

export type ListState =
  | { status: 'loading' }
  | { status: 'ready'; listings: ProjectListing[] }
  | { status: 'failed'; error: ProjectError };

/** The projects of the current folder; `reload()` reads the folder again. */
export function useProjectList(): { list: ListState; reload(): void } {
  const { storage, projectsRoot } = useAppContext();
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let current = true;

    void listProjects(storage, projectsRoot).then((result) => {
      if (!current) {
        return;
      }

      setList(
        result.ok
          ? { status: 'ready', listings: result.value }
          : { status: 'failed', error: result.error },
      );
    });

    return () => {
      current = false;
    };
  }, [storage, projectsRoot, reloads]);

  return { list, reload: () => setReloads((n) => n + 1) };
}
