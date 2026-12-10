import type { StorageAdapter } from '../adapter';
import { fail, ok } from './result';
import type { Project, ProjectResult } from './types';

export const SCHEMAS_DIR = 'schemas';

type Located = { path: string; index: number };

/** Where the schema file lives and where its entry is; the path is refused when it could leave `schemas/`. */
export function locate(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
): ProjectResult<Located> {
  const index = project.manifest.schemas.findIndex((entry) => entry.id === schemaId);
  const entry = project.manifest.schemas[index];
  if (entry === undefined) return fail({ code: 'schema_not_found', path: project.dir, schemaId });
  const path = adapter.join(project.dir, entry.file);
  const segments = entry.file.split('/');
  const safe =
    segments.length > 1 &&
    segments[0] === SCHEMAS_DIR &&
    segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
  return safe ? ok({ path, index }) : fail({ code: 'unsafe_path', path, schemaId });
}
