import type { StorageAdapter } from '../../common/types/storage/adapter';
import type {
  DeleteSchemaOptions,
  Project,
  ProjectResult,
} from '../../common/types/storage/project';
import { nameToRestore, namedByOwnId, ownerTitle, removeFilesOfDeleted } from './contracts-sweep';
import { timestamp, touched, writeChangedManifest } from './manifest';
import { locate } from './schema-path';
import { enqueueWrite } from './write-queue';

/**
 * Drops the schema from `project.json`, then deletes its file and its contracts file. `project.json` goes first: a file
 * left behind (the removals are best effort and independent) is harmless, an entry without a file is not. Whose the two
 * files are is said by the ids inside them, not by the name: a file of a schema that stays is not removed, nor are
 * contracts whose `schemaId` names another schema, nor a file that cannot be read (`removeFilesOfDeleted`). A file
 * left behind stays in the folder for good. When `project.json` has lost the entry already, or the file is named by
 * the id of the schema (`namedByOwnId`), only a file that says it is of this schema goes. `onKept`: the file of the
 * deleted schema was left because it holds another schema, one that `project.json` keeps under another file.
 */
export function deleteSchema(
  adapter: StorageAdapter,
  project: Project,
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
    // another writer deleted it first: what lies under its names by now may be all there is of another schema
    let gone = false;
    const saved = await writeChangedManifest(
      { adapter, dir: project.dir },
      touched(project, { schemas }, timestamp(options)),
      {
        removedId: schemaId,
        // the files to remove are those `project.json` names now
        onRemoved: (now) => {
          if (now === null) {
            gone = true;
          } else {
            file = now;
          }
        },
      },
    );

    if (!saved.ok) {
      return saved;
    }

    const ownOnly = gone || namedByOwnId({ id: schemaId, file });
    const inside = await removeFilesOfDeleted(
      { adapter, project: saved.value },
      { file, schemaId, isOwnOnly: ownOnly },
    );
    // one that stays in memory only has no record to give a name back to
    const owner = saved.gone?.includes(inside ?? '')
      ? undefined
      : saved.value.manifest.schemas.find((e) => e.id === inside);

    if (owner !== undefined) {
      options?.onKept?.({
        ownerId: owner.id,
        // the name the list shows from now on: the deletion has read `project.json` anew (G-18)
        owner: ownerTitle(owner),
        path: adapter.join(project.dir, file),
        file: nameToRestore(owner.file, file),
      });
    }

    return saved;
  });
}
