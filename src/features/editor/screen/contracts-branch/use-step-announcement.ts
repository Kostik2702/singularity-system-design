import { useCallback, useState } from 'react';
import { HISTORY_STEP } from '../../../../common/constants/editor/history-step';
import type { EditorStore } from '../../../../common/types/editor/store';
import type { Announcement } from '../../../../common/types/features/contracts/announcer';
import type { HistoryStep } from '../../../../common/types/features/editor/session-view';
import { useTranslation } from '../../../../i18n';
import { edgesLabel } from '../edges-label';

// FR-5: undo and redo of this view are told to the reader by the screen, which owns the status line
export function useStepAnnouncement(store: EditorStore) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Pick<Announcement, 'id' | 'text'> | null>(null);
  const onStep = useCallback(
    (kind: HistoryStep, edgeIds: readonly string[]) => {
      const edge = edgesLabel(store.getState().schema, edgeIds);
      const text = t(kind === HISTORY_STEP.undo ? 'contracts.undone' : 'contracts.redone', {
        edge,
      });

      setStep((previous) => ({ id: (previous?.id ?? 0) + 1, text }));
    },
    [store, t],
  );

  return { step, onStep };
}
