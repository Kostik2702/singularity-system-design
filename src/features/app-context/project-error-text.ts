import type { TFunction } from 'i18next';
import type { ProjectErrorPhase } from '../../common/types/features/app-context/project-error-text';
import type { ProjectError } from '../../common/types/storage/project';
import { MODEL_ERROR } from '../../common/constants/model/model-error';
import { PROJECT_ERROR_PHASE } from '../../common/constants/features/project-error-phase';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { DOC_PART } from '../../common/constants/model/doc-part';

/** A failed project operation inside the persistence `save`; `lastError` of the persistence carries it. */
export class ProjectOpError extends Error {
  readonly projectError: ProjectError;

  constructor(projectError: ProjectError) {
    super(`Project operation failed: ${projectError.code} (${projectError.path})`);
    this.name = 'ProjectOpError';
    this.projectError = projectError;
  }
}

const MANIFEST_TEXT = {
  corrupt: 'errors.manifestUnreadable',
  newer_version: 'errors.manifestTooNew',
  io: 'errors.manifestIo',
} as const;

const SECTIONS = {
  nodes: 'errors.sectionNodes',
  edges: 'errors.sectionEdges',
  layout: 'errors.sectionLayout',
} as const;
const SECTION_ORDER = Object.keys(SECTIONS);

/**
 * The reserved word to replace, when the file is refused for such words only: nodes before edges before layout,
 * by element number, the id of an element before its keys. Null: the file has another error too.
 */
function reservedText(t: TFunction, { formatErrors, path }: ProjectError): string | null {
  if (!formatErrors?.every((e) => e.reserved)) {
    return null;
  }

  const rank = (e: (typeof formatErrors)[number]) =>
    SECTION_ORDER.indexOf(e.reserved!.section) * 1e9 +
    e.reserved!.at * 2 +
    (e.code === MODEL_ERROR.reservedId ? 0 : 1);
  const first = [...formatErrors].sort((a, b) => rank(a) - rank(b))[0]?.reserved;

  if (!first) {
    return null;
  }

  return t('errors.reservedId', { section: t(SECTIONS[first.section]), id: first.word, path });
}

/** What the user is told is wrong with the file. */
export function projectErrorText(
  t: TFunction,
  error: ProjectError,
  phase: ProjectErrorPhase,
): string {
  const path = error.path;

  if (phase === PROJECT_ERROR_PHASE.list) {
    // io / not_found: the file may be intact, so it is never called damaged.
    if (error.code === PROJECT_ERROR.corrupt) {
      return t('projects.corrupted');
    }

    return error.code === PROJECT_ERROR.newerVersion
      ? t('projects.newerVersion')
      : t('projects.unreadable');
  }

  // whatever the storage said of the file: there is nothing to check, the schema was removed (SSD-835)
  if (error.removed) {
    return t('errors.schemaRemoved');
  }

  switch (error.code) {
    case PROJECT_ERROR.corrupt: {
      // a file that holds something else is not one to delete, whatever else is wrong with it (SSD-790)
      const { holds } = error;

      if (holds === undefined) {
        return reservedText(t, error) ?? t('errors.fileCorrupted', { path });
      }

      if (holds.name === '') {
        return t('errors.schemaFileNotThis', { path });
      }

      const key = holds.listed ? 'errors.schemaFileForeign' : 'errors.schemaFileOutsider';

      return t(key, { path, owner: holds.name });
    }

    case PROJECT_ERROR.newerVersion:
      return t('errors.fileTooNew', { path });
    case PROJECT_ERROR.manifestUnreadable:
      // the file is named by the key, so a text that says "the file was not overwritten" never says "damaged"
      if (error.schemaWritten) {
        return t('errors.manifestSchemaSaved', { path });
      }

      return t(MANIFEST_TEXT[error.reason ?? PROJECT_ERROR.io], { path });
    case PROJECT_ERROR.contractsPathConflict:
      if (error.clash === DOC_PART.contracts && error.ownerName && error.ownerFile) {
        return t('errors.contractsPathConflictContracts', {
          path,
          owner: error.ownerName,
          // the file name without the folder, as the blocked panel shows it
          file: error.ownerFile.split('/').pop(),
        });
      }

      return error.ownerName
        ? t('errors.contractsPathConflict', { path, owner: error.ownerName })
        : t('errors.contractsPathConflictNoOwner', { path });
    case PROJECT_ERROR.schemaMismatch:
      return t('errors.contractsSchemaMismatch', { path });
    case PROJECT_ERROR.projectMismatch:
      return t('errors.projectMismatch', { path });
    default:
      return failedPathText(t, phase, path);
  }
}

/** The generic "could not read / write <path>" text. */
export function failedPathText(
  t: TFunction,
  phase: typeof PROJECT_ERROR_PHASE.read | typeof PROJECT_ERROR_PHASE.write,
  path: string,
): string {
  return t(phase === PROJECT_ERROR_PHASE.read ? 'errors.readFailed' : 'errors.writeFailed', {
    path,
  });
}

/** Why the operation failed, in words; empty when the error carries no project failure. */
export function errorReason(t: TFunction, error: unknown): string {
  return error instanceof ProjectOpError
    ? projectErrorText(t, error.projectError, PROJECT_ERROR_PHASE.write)
    : '';
}
