import type {
  PersistenceStatusInput,
  PersistenceStatus,
} from '../../common/types/editor/persistence-status';
import { PERSISTENCE_STATUS } from '../../common/constants/editor/persistence-status';

/** A running write wins over everything; a clean document is `saved` whatever failed before. */
export function deriveStatus({
  writing,
  dirty,
  failed,
}: PersistenceStatusInput): PersistenceStatus {
  if (writing) {
    return PERSISTENCE_STATUS.saving;
  }

  if (!dirty) {
    return PERSISTENCE_STATUS.saved;
  }

  return failed ? PERSISTENCE_STATUS.error : PERSISTENCE_STATUS.dirty;
}
