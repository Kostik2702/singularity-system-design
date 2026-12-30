import type {
  DeleteSchemaOptions,
  Project,
  ProjectResult,
} from '@/common/types/storage/projects/project';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import {
  nameToRestore,
  isNamedByOwnId,
  ownerTitle,
  removeFilesOfDeleted,
} from '@/storage/projects/contracts/sweep';
import { timestamp, touched, writeChangedManifest } from '@/storage/projects/manifest/manifest';
import { enqueueWrite } from '@/storage/projects/write-queue';
import { locate } from './schema-path';

/**
 * `project.json` goes first: a file left behind is harmless, an entry without a file is not. The
 * ids inside the files, not their names, say whose they are. See docs/code/storage.md
 */
export function deleteSchema(
  { adapter, project }: ProjectInStorage,
  schemaId: string,
  options?: DeleteSchemaOptions,
): Promise<ProjectResult<Project>> {
  return enqueueWrite(adapter, project.dir, async () => {
    const located = locate(adapter, project, schemaId);

    if (!located.ok) {
      return located;
    }

    const { index, entry } = located.value;

    const schemas = project.manifest.schemas.filter((_, i) => i !== index);
    let { file } = entry;
    // Another writer deleted it first: what lies under its names by now may be all there is of another schema
    let isGone = false;
    const saved = await writeChangedManifest(
      { adapter, dir: project.dir },
      touched(project, { schemas }, timestamp(options)),
      {
        removedId: schemaId,
        // The files to remove are those `project.json` names now
        onRemoved: (now) => {
          if (now === null) {
            isGone = true;
          } else {
            file = now;
          }
        },
      },
    );

    if (!saved.ok) {
      return saved;
    }

    const isOwnOnly = isGone || isNamedByOwnId({ id: schemaId, file });
    const inside = await removeFilesOfDeleted(
      { adapter, project: saved.value },
      { file, schemaId, isOwnOnly },
    );
    // One that stays in memory only has no record to give a name back to
    const owner = saved.gone?.includes(inside ?? '')
      ? undefined
      : saved.value.manifest.schemas.find((candidate) => candidate.id === inside);

    if (owner !== undefined) {
      options?.onKept?.({
        ownerId: owner.id,
        // The name the list shows from now on: the deletion has read `project.json` anew
        owner: ownerTitle(owner),
        path: adapter.join(project.dir, file),
        file: nameToRestore(owner.file, file),
      });
    }

    return saved;
  });
}
