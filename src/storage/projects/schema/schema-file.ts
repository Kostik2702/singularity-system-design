import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { MovedFileRefusal } from '@/common/types/storage/projects/manifest';
import type { Project, ProjectError, ProjectResult } from '@/common/types/storage/projects/project';
import type { ManifestCopies } from '@/common/types/storage/projects/manifest-merge';
import type { ProjectPlace } from '@/common/types/storage/projects/project-place';
import type { RefusedFile } from '@/common/types/storage/projects/refused-file';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { serializeSchema } from '@/storage/serialization';
import { otherFileIn, ownerTitle } from '@/storage/projects/contracts/sweep';
import { repeatIfMoved } from '@/storage/projects/manifest/manifest';
import { attempt } from '@/storage/projects/result';
import { enqueueWrite } from '@/storage/projects/write-queue';

/**
 * An operation on the file of the schema `schemaId`, in the write queue of the project, run once more when the file
 * `project.json` names for it changes under it, or the entry goes with that file (`repeatIfMoved`).
 */
export function onSchemaFile(
  place: ProjectPlace,
  schemaId: string,
  run: (moved: MovedFileRefusal) => Promise<ProjectResult<Project>>,
): Promise<ProjectResult<Project>> {
  return enqueueWrite(place.adapter, place.dir, async () => {
    const done = (result: ProjectResult<Project>) => (result.ok ? result.value : null);
    const repeated = await repeatIfMoved(place, { key: 'id', schemaId }, { run, done });

    return repeated.result;
  });
}

export function writeSchema(
  adapter: StorageAdapter,
  path: string,
  schema: SchemaFile,
): Promise<ProjectResult<void>> {
  return attempt(path, () => adapter.writeText(path, serializeSchema(schema)));
}

/**
 * A `corrupt` refusal of the file of `schemaId`, with what `content`, the very content refused,
 * says about whose it is. The project's schemas are those of `manifest`, in memory, and of `disk`.
 */
export function withHolder(
  error: ProjectError,
  { content, schemaId }: RefusedFile,
  { manifest, disk }: ManifestCopies,
): ProjectError {
  const other = error.code === PROJECT_ERROR.corrupt ? otherFileIn(content, schemaId) : null;

  if (other === null) {
    return error;
  }

  const entry = [...manifest.schemas, ...(disk?.schemas ?? [])].find(
    (listed) => listed.id === other.id,
  );
  const holds = entry
    ? { name: ownerTitle(entry), isListed: true }
    : { name: other.name.trim(), isListed: false };

  return { ...error, holds };
}
