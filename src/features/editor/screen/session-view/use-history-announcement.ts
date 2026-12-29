import { useEffect, useState } from 'react';
import { HISTORY_STEP } from '../../../../common/constants/editor/history-step';
import { DOC_PART } from '../../../../common/constants/model/doc-part';
import type { Announcement } from '../../../../common/types/features/contracts/announcer';
import type {
  HistoryAnnouncementInput,
  HistoryStep,
} from '../../../../common/types/features/editor/session-view';
import { edgesLabel } from '../edges-label';

const ANNOUNCEMENT_MS = 6000;

/** What a step that changed contracts says: by what it changed, then by which way it went. */
const ANNOUNCEMENT_KEYS = {
  reversal: { undo: 'contracts.reverseUndone', redo: 'contracts.reverseRedone' },
  contracts: { undo: 'contracts.undone', redo: 'contracts.redone' },
} as const;

export function useHistoryAnnouncement({ store, commands, t }: HistoryAnnouncementInput) {
  const [announcement, setAnnouncement] = useState<Pick<Announcement, 'id' | 'text'> | null>(null);

  // FR-85: the schema view undoes any step; one that changed contracts says so
  const stepWithMessage = (step: HistoryStep) => {
    const state = store.getState();
    const scope = step === HISTORY_STEP.undo ? state.undoScope : state.redoScope;

    // no step (the sheet is being switched, a reversal waits for the contracts): nothing to announce
    if (!commands[step]()) {
      return;
    }

    if (scope?.kind !== DOC_PART.contracts && scope?.kind !== DOC_PART.reversal) {
      return;
    }

    // after the step: a reversal reads as the edge now is, "back to A → B" after an undo, "now B → A" after a redo
    const label = edgesLabel(store.getState().schema, scope.edges);
    const key = ANNOUNCEMENT_KEYS[scope.kind][step];

    setAnnouncement((previous) => ({
      id: (previous?.id ?? 0) + 1,
      text: t(key, { edge: label }),
    }));
  };

  useEffect(() => {
    if (announcement === null) {
      return;
    }

    const timer = setTimeout(() => setAnnouncement(null), ANNOUNCEMENT_MS);

    return () => clearTimeout(timer);
  }, [announcement]);

  return { announcement, stepWithMessage };
}
