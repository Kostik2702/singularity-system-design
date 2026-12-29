import type { ValueOf } from '../../shared/value-of';
import type { PROJECT_ERROR_PHASE } from '../../../constants/features/project-error-phase';

/**
 * Where the failure happened; it picks the wording of the generic failure.
 * `read` and `write` name the file with its path; `list` is a row of the projects list (no path).
 */
export type ProjectErrorPhase = ValueOf<typeof PROJECT_ERROR_PHASE>;
