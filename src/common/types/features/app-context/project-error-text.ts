import type { TFunction } from 'i18next';
import type { FormatError } from '@/common/types/storage/serialization/format-error';
import type { ProjectError } from '@/common/types/storage/projects/project';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { PROJECT_ERROR_PHASE } from '@/common/constants/features/project-error-phase';

/**
 * Picks the wording of the generic failure. `read` and `write` name the file with its path; `list`
 * is a row of the projects list, without a path.
 */
export type ProjectErrorPhase = ValueOf<typeof PROJECT_ERROR_PHASE>;

export interface ReservedFormatError extends FormatError {
  reserved: NonNullable<FormatError['reserved']>;
}

export type ProjectCodeText = (t: TFunction, error: ProjectError) => string;
