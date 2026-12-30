import type {
  PersistenceStatusInput,
  PersistenceStatus,
} from '@/common/types/editor/persistence-status';
import { PERSISTENCE_STATUS } from '@/common/constants/editor/persistence-status';

/** A running write wins over everything; a clean document is `saved` whatever failed before. */
export function deriveStatus({
  isWriting,
  isDirty,
  hasFailed,
}: PersistenceStatusInput): PersistenceStatus {
  if (isWriting) {
    return PERSISTENCE_STATUS.saving;
  }

  if (!isDirty) {
    return PERSISTENCE_STATUS.saved;
  }

  return hasFailed ? PERSISTENCE_STATUS.error : PERSISTENCE_STATUS.dirty;
}
