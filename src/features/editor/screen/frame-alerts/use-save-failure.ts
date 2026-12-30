import { useSyncExternalStore } from 'react';
import type { TFunction } from 'i18next';
import type { Persistence } from '@/common/types/editor/persistence';
import type { SaveFailure } from '@/common/types/editor/persistence-writer';
import { errorReason } from '@/features/app-context';
import { saveErrorText } from '@/features/editor/screen/errors';

function saveTextOf(t: TFunction, failure: SaveFailure | null, saveError: Error | null): string {
  const shownError = failure?.error ?? saveError;

  if (!failure?.isContractsOnly) {
    return saveErrorText(t, shownError);
  }

  const reason = errorReason(t, shownError);

  return `${t('contracts.saveFailed')}${reason === '' ? '' : ` ${reason}`}`;
}

export function useSaveFailure(persistence: Persistence, t: TFunction) {
  const saveState = useSyncExternalStore(persistence.subscribe, () => persistence.status);
  const saveError = useSyncExternalStore(persistence.subscribe, () => persistence.lastError);
  // Both files failed: the text of the schema covers it. Only the contracts refused: their own
  // text. A stand-in without `failure` gets the text of the schema.
  const failure = useSyncExternalStore(persistence.subscribe, () => persistence.failure);

  return { saveState, saveText: saveTextOf(t, failure, saveError) };
}
