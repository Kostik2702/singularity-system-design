import type { TFunction } from 'i18next';
import type { ProjectError } from '../../storage/projects';

/** A failed project operation inside the persistence `save`; `lastError` of the persistence carries it. */
export class ProjectOpError extends Error {
  readonly projectError: ProjectError;

  constructor(projectError: ProjectError) {
    super(`Project operation failed: ${projectError.code} (${projectError.path})`);
    this.name = 'ProjectOpError';
    this.projectError = projectError;
  }
}

/**
 * Where the failure happened; it picks the wording of the generic failure.
 * `read` and `write` name the file with its path; `list` is a row of the projects list (no path).
 */
export type ProjectErrorPhase = 'read' | 'write' | 'list';

const MANIFEST_TEXT = {
  corrupt: 'errors.manifestUnreadable',
  newer_version: 'errors.manifestTooNew',
  io: 'errors.manifestIo',
} as const;

/** What the user is told is wrong with the file. */
export function projectErrorText(
  t: TFunction,
  error: ProjectError,
  phase: ProjectErrorPhase,
): string {
  const path = error.path;
  if (phase === 'list') {
    // io / not_found: the file may be intact, so it is never called damaged.
    if (error.code === 'corrupt') return t('projects.corrupted');
    return error.code === 'newer_version' ? t('projects.newerVersion') : t('projects.unreadable');
  }
  switch (error.code) {
    case 'corrupt':
      return t('errors.fileCorrupted', { path });
    case 'newer_version':
      return t('errors.fileTooNew', { path });
    case 'manifest_unreadable':
      // the file is named by the key, so a text that says "the file was not overwritten" never says "damaged"
      if (error.schemaWritten) return t('errors.manifestSchemaSaved', { path });
      return t(MANIFEST_TEXT[error.reason ?? 'io'], { path });
    case 'contracts_path_conflict':
      if (error.clash === 'contracts' && error.ownerName && error.ownerFile)
        return t('errors.contractsPathConflictContracts', {
          path,
          owner: error.ownerName,
          // the file name without the folder, as the blocked panel shows it
          file: error.ownerFile.split('/').pop(),
        });
      return error.ownerName
        ? t('errors.contractsPathConflict', { path, owner: error.ownerName })
        : t('errors.contractsPathConflictNoOwner', { path });
    case 'schema_mismatch':
      return t('errors.contractsSchemaMismatch', { path });
    case 'project_mismatch':
      return t('errors.projectMismatch', { path });
    default:
      return failedPathText(t, phase, path);
  }
}

/** The generic "could not read / write <path>" text. */
export function failedPathText(t: TFunction, phase: 'read' | 'write', path: string): string {
  return t(phase === 'read' ? 'errors.readFailed' : 'errors.writeFailed', { path });
}

/** Why the operation failed, in words; empty when the error carries no project failure. */
export function errorReason(t: TFunction, error: unknown): string {
  return error instanceof ProjectOpError ? projectErrorText(t, error.projectError, 'write') : '';
}
