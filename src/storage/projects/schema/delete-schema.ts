import type {
  DeleteSchemaOptions,
  Project,
  ProjectResult,
} from '@/common/types/storage/projects/project';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import { manifestPath } from '@/storage/projects/manifest/manifest';
import { attempt } from '@/storage/projects/result';
import { enqueueWrite } from '@/storage/projects/write-queue';

/**
 * `project.json` goes first: a file left behind is harmless, an entry without a file is not. The
 * ids inside the files, not their names, say whose they are. See docs/code/storage.md
 */
export function deleteSchema(
  place: ProjectInStorage,
  schemaId: string,
  options?: DeleteSchemaOptions,
): Promise<ProjectResult<Project>> {
  const { adapter, project } = place;

  return enqueueWrite(adapter, project.dir, async () => {
    // The code of the deletion is a chunk of its own, loaded inside the place it holds in the write queue
    const loaded = await attempt(
      manifestPath(adapter, project.dir),
      () => import('@/storage/projects/contracts/sweep/deletion'),
    );

    if (!loaded.ok) {
      return loaded;
    }

    return loaded.value.deleteInPlace(place, schemaId, options);
  });
}
