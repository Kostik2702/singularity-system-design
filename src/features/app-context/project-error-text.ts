import type { TFunction } from 'i18next';
import type { FailedSave } from '@/common/types/features/app-context/failed-save';
import type {
  ProjectCodeText,
  ProjectErrorPhase,
  ReservedFormatError,
} from '@/common/types/features/app-context/project-error-text';
import type { FormatError } from '@/common/types/storage/serialization/format-error';
import type { ProjectError } from '@/common/types/storage/projects/project';
import { WINDOW_ONLY_PART } from '@/common/constants/editor/window-only-part';
import { MODEL_ERROR } from '@/common/constants/model/model-error';
import { PROJECT_ERROR_PHASE } from '@/common/constants/features/project-error-phase';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { DOC_PART } from '@/common/constants/model/doc-part';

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

/** Keeps the sections apart in the rank of a reserved word: no file has so many elements. */
const SECTION_RANK_STEP = 1e9;

function isReservedError(error: FormatError): error is ReservedFormatError {
  return Boolean(error.reserved);
}

/** The place of a reserved word in the order of replacing: the lower, the earlier. */
function reservedRank({ code, reserved }: ReservedFormatError): number {
  const idOrKey = code === MODEL_ERROR.reservedId ? 0 : 1;

  return SECTION_ORDER.indexOf(reserved.section) * SECTION_RANK_STEP + reserved.at * 2 + idOrKey;
}

/**
 * The reserved word to replace, when the file is refused for such words only: nodes before edges before layout,
 * by element number, the id of an element before its keys. Null: the file has another error too.
 */
function reservedText(t: TFunction, { formatErrors, path }: ProjectError): string | null {
  if (!formatErrors?.every(isReservedError)) {
    return null;
  }

  const ordered = [...formatErrors].sort((left, right) => reservedRank(left) - reservedRank(right));
  const first = ordered[0]?.reserved;

  if (!first) {
    return null;
  }

  return t('errors.reservedId', { section: t(SECTIONS[first.section]), id: first.word, path });
}

/** The codes with words of their own; `null` is told as a failed reading or writing of the path. */
const CODE_TEXT: Record<ProjectError['code'], ProjectCodeText | null> = {
  [PROJECT_ERROR.corrupt]: corruptText,
  [PROJECT_ERROR.newerVersion]: (t, { path }) => t('errors.fileTooNew', { path }),
  [PROJECT_ERROR.manifestUnreadable]: manifestText,
  [PROJECT_ERROR.contractsPathConflict]: contractsConflictText,
  [PROJECT_ERROR.schemaMismatch]: mismatchText,
  [PROJECT_ERROR.projectMismatch]: (t, { path }) => t('errors.projectMismatch', { path }),
  [PROJECT_ERROR.io]: null,
  [PROJECT_ERROR.notFound]: null,
  [PROJECT_ERROR.invalidName]: null,
  [PROJECT_ERROR.schemaNotFound]: null,
  [PROJECT_ERROR.unsafePath]: null,
};

export function projectErrorText(
  t: TFunction,
  error: ProjectError,
  phase: ProjectErrorPhase,
): string {
  const path = error.path;

  if (phase === PROJECT_ERROR_PHASE.list) {
    return listText(t, error);
  }

  // Whatever the storage said of the file: there is nothing to check, the schema was removed
  if (error.isRemoved) {
    return t('errors.schemaRemoved');
  }

  const textOfCode = CODE_TEXT[error.code];

  // Not only `null`: a code the type does not know gets the generic words too
  return textOfCode ? textOfCode(t, error) : failedPathText(t, phase, path);
}

/** The short word of the project list. */
function listText(t: TFunction, { code }: ProjectError): string {
  // `io` / `not_found`: the file may be intact, so it is never called damaged.
  if (code === PROJECT_ERROR.corrupt) {
    return t('projects.corrupted');
  }

  return code === PROJECT_ERROR.newerVersion
    ? t('projects.newerVersion')
    : t('projects.unreadable');
}

function corruptText(t: TFunction, error: ProjectError): string {
  // A file that holds something else is not one to delete, whatever else is wrong with it
  const { holds, path } = error;

  if (holds === undefined) {
    return reservedText(t, error) ?? t('errors.fileCorrupted', { path });
  }

  if (holds.name === '') {
    return t('errors.schemaFileNotThis', { path });
  }

  const key = holds.isListed ? 'errors.schemaFileForeign' : 'errors.schemaFileOutsider';

  return t(key, { path, owner: holds.name });
}

// With `holds` it is the file of the schema that holds something else, told by the words of `corrupt`
function mismatchText(t: TFunction, error: ProjectError): string {
  return error.holds === undefined
    ? t('errors.contractsSchemaMismatch', { path: error.path })
    : corruptText(t, error);
}

function manifestText(t: TFunction, { isSchemaWritten, reason, path }: ProjectError): string {
  // The file is named by the key, so a text that says "the file was not overwritten" never says "damaged"
  if (isSchemaWritten) {
    return t('errors.manifestSchemaSaved', { path });
  }

  return t(MANIFEST_TEXT[reason ?? PROJECT_ERROR.io], { path });
}

function contractsConflictText(t: TFunction, error: ProjectError): string {
  const { clash, ownerName, ownerFile, path } = error;

  if (clash === DOC_PART.contracts && ownerName && ownerFile) {
    return t('errors.contractsPathConflictContracts', {
      path,
      owner: ownerName,
      // The file name without the folder, as the blocked panel shows it
      file: ownerFile.split('/').pop(),
    });
  }

  return ownerName
    ? t('errors.contractsPathConflict', { path, owner: ownerName })
    : t('errors.contractsPathConflictNoOwner', { path });
}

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
  if (!(error instanceof ProjectOpError)) {
    return '';
  }

  const { projectError } = error;
  // A write that only read by then says so: "check the folder is writable" is not said of it
  const phase = projectError.isReading ? PROJECT_ERROR_PHASE.read : PROJECT_ERROR_PHASE.write;

  return projectErrorText(t, projectError, phase);
}

/** The first sentence of the error line of a question: of the part whose write was refused. */
export function failedSaveText(t: TFunction, save: FailedSave): string {
  // A part that is only in the window is lost whole, so nothing is said of changes, unless the sheet
  // has an edit of its own
  if (save.windowOnlyPart && save.windowOnlyPart !== WINDOW_ONLY_PART.contractsWithSheetEdit) {
    return t(save.hasRefusedContracts ? 'closing.notSavedContracts' : 'closing.notSavedSchema');
  }

  // With half of a reversal the contracts file is said to be written, so this one keeps the diagram
  const isOfContracts = save.hasRefusedContracts && save.hasHalfSavedLink !== true;

  return t(isOfContracts ? 'closing.failedContracts' : 'closing.failed');
}
