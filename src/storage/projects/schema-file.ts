import type { SchemaFile } from '../../common/types/model/schema/schema';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import type { MovedFileRefusal } from '../../common/types/storage/manifest';
import type { Project, ProjectError, ProjectResult } from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { serializeSchema } from '../serialization';
import { otherFileIn, ownerTitle } from './contracts-sweep';
import { repeatIfMoved } from './manifest';
import { attempt } from './result';
import { enqueueWrite } from './write-queue';

/**
 * An operation on the file of the schema `schemaId`, in the write queue of the project, run once more when the file
 * `project.json` names for it changes under it, or the entry goes with that file (`repeatIfMoved`).
 */
export const onSchemaFile = (
  adapter: StorageAdapter,
  dir: string,
  schemaId: string,
  run: (moved: MovedFileRefusal) => Promise<ProjectResult<Project>>,
): Promise<ProjectResult<Project>> =>
  enqueueWrite(adapter, dir, async () => {
    const done = (result: ProjectResult<Project>) => (result.ok ? result.value : null);

    return (await repeatIfMoved(adapter, dir, 'id', schemaId, run, done)).result;
  });

/** Writes the text of a schema into `path`. */
export const writeSchema = (
  adapter: StorageAdapter,
  path: string,
  schema: SchemaFile,
): Promise<ProjectResult<void>> =>
  attempt(path, () => adapter.writeText(path, serializeSchema(schema)));

/**
 * A `corrupt` refusal of the file of the schema `schemaId`, with what `content`, the very content refused, says about
 * whose it is (SSD-790). The project has a schema that `memory` or `disk`, `project.json` as it lies now, has.
 */
export function withHolder(
  error: ProjectError,
  content: Uint8Array,
  schemaId: string,
  memory: Project,
  disk: Project['manifest'] | null,
): ProjectError {
  const other = error.code === PROJECT_ERROR.corrupt ? otherFileIn(content, schemaId) : null;

  if (other === null) {
    return error;
  }

  const entry = [...memory.manifest.schemas, ...(disk?.schemas ?? [])].find(
    (e) => e.id === other.id,
  );
  const holds = entry
    ? { name: ownerTitle(entry), listed: true }
    : { name: other.name.trim(), listed: false };

  return { ...error, holds };
}
