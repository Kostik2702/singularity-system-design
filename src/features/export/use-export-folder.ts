import { useCallback, useEffect, useState } from 'react';
import type {
  ExportFolder,
  ExportFolderSource,
} from '@/common/types/features/export/export-dialog';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { pathKey, readManifestOnDisk } from '@/storage/projects';

export function useExportFolder({
  open,
  project,
  storage,
  chosen,
}: ExportFolderSource): ExportFolder {
  // Another project lies in the folder by now: found when the window opens and before a write.
  const [isForeign, setForeign] = useState(false);
  // Picked in answer to the warning: the person's own choice, not checked again.
  const [trusted, setTrusted] = useState<string>();

  const folder = chosen ?? storage.join(project.dir, 'export');
  const isDoubtful = folder !== trusted && isInFolder(folder, project.dir);
  const isWithheld = isForeign && isDoubtful;

  // Reads only: `openProject` would also remove the temporary files in another project's folder.
  const holdsForeignProject = useCallback(async () => {
    const read = await readManifestOnDisk(storage, project.dir, project.manifest.id);

    return !read.ok && read.error.code === PROJECT_ERROR.projectMismatch;
  }, [storage, project.dir, project.manifest.id]);

  useEffect(() => {
    if (!open) {
      return;
    }

    let isLive = true;

    // Only raises the warning: a late answer cannot take away the one found by the click
    void holdsForeignProject().then((isFound) => {
      if (isLive && isFound) {
        setForeign(true);
      }
    });

    return () => {
      isLive = false;
      setForeign(false);
    };
  }, [open, holdsForeignProject]);

  return { folder, isDoubtful, isWithheld, trusted, setTrusted, setForeign, holdsForeignProject };
}

/** The folder of the project or any in it: whole segments of the path, in any case and Unicode form. */
function isInFolder(folder: string, dir: string): boolean {
  return `${pathKey(folder)}/`.startsWith(`${pathKey(dir)}/`);
}
