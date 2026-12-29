import type {
  PersistenceStatusInput,
  PersistenceStatus,
} from '../../common/types/editor/persistence-status';

/** A running write wins over everything; a clean document is `saved` whatever failed before. */
export function deriveStatus({
  writing,
  dirty,
  failed,
}: PersistenceStatusInput): PersistenceStatus {
  if (writing) {
    return 'saving';
  }

  if (!dirty) {
    return 'saved';
  }

  return failed ? 'error' : 'dirty';
}
