import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import type { LocatedSchema } from '@/common/types/storage/projects/schema/schema-path';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { fail, ok } from '@/storage/projects/result';

export const SCHEMAS_DIR = 'schemas';
export const MANIFEST_FILE = 'project.json';

/** Whether a `file` of `project.json` names a file inside `schemas/`: no `..`, no `.`, no empty segment. */
export function isSchemaPath(file: string): boolean {
  const segments = file.split('/');

  return (
    segments.length > 1 &&
    segments[0] === SCHEMAS_DIR &&
    segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..')
  );
}

/** Where the schema file lives and where its entry is; the path is refused when it could leave `schemas/`. */
export function locate(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
): ProjectResult<LocatedSchema> {
  const index = project.manifest.schemas.findIndex((entry) => entry.id === schemaId);
  const entry = project.manifest.schemas[index];

  if (entry === undefined) {
    return fail({ code: PROJECT_ERROR.schemaNotFound, path: project.dir, schemaId });
  }

  const path = adapter.join(project.dir, entry.file);

  return isSchemaPath(entry.file)
    ? ok({ path, index, entry })
    : fail({ code: PROJECT_ERROR.unsafePath, path, schemaId });
}

/** For a schema that is listed for sure: a missing entry is a bug of the program, not a state of the project. */
export function requireEntry(
  schemas: readonly ProjectSchemaEntry[],
  schemaId: string,
): ProjectSchemaEntry {
  const entry = schemas.find((listed) => listed.id === schemaId);

  if (entry === undefined) {
    throw new Error(`No entry of the schema ${schemaId}`);
  }

  return entry;
}
