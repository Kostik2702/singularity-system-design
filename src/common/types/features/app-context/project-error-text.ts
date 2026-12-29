import type { TFunction } from 'i18next';
import type { FormatError } from '../../storage/format-error';
import type { ProjectError } from '../../storage/project';
import type { ValueOf } from '../../shared/value-of';
import type { PROJECT_ERROR_PHASE } from '../../../constants/features/project-error-phase';

/**
 * Where the failure happened; it picks the wording of the generic failure.
 * `read` and `write` name the file with its path; `list` is a row of the projects list (no path).
 */
export type ProjectErrorPhase = ValueOf<typeof PROJECT_ERROR_PHASE>;

/** An error of the format check that refuses a file for a reserved word. */
export interface ReservedFormatError extends FormatError {
  reserved: NonNullable<FormatError['reserved']>;
}

/** The words for one code of a failure. */
export type ProjectCodeText = (t: TFunction, error: ProjectError) => string;
