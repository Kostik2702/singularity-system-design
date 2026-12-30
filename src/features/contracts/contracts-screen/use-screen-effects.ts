import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ContractsBlock } from '@/common/types/editor/store';
import type { Announcer } from '@/common/types/features/contracts/announcer';
import type {
  BlockedAgainInput,
  ContractsScreenContext,
  ContractsScreenEffectsInput,
  ContractsScreenView,
} from '@/common/types/features/contracts/contracts-screen';
import type { ContractsPhaseKind } from '@/common/types/features/contracts/slice';
import type { Translate } from '@/common/types/features/contracts/translate';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { FOCUS_TARGET } from '@/common/constants/features/contracts/focus-target';
import { CONTRACT_LIST_KIND } from '@/common/constants/features/contracts/contract-list-kind';
import { rowTitle } from '@/features/contracts/contract-row';
import { useStandingAction, useStepsHeard } from '@/features/contracts/status-line';
import { goBack } from './navigation';
import { isBlockedAnew } from './use-retry';
import { focusTarget, useEscapeBack, usePhaseFocus, useRequestedFocus } from './use-view-focus';

function useDeletedNotice(
  { t, view, focus }: ContractsScreenContext,
  announce: Announcer['announce'],
): void {
  const { goneCount } = view;
  const { rootRef, shouldSkipListRef } = focus;
  // Gone without the detail's button: say the contract was removed instead of announcing the list.
  // An effect event: a change of the language is not another deletion.
  const announceDeletion = useEffectEvent(() => {
    shouldSkipListRef.current = true;
    announce(t('announce.deleted'));

    // Vanishing is not a return: the list starts from the top.
    if (rootRef.current !== null) {
      rootRef.current.scrollTop = 0;
    }

    focusTarget(rootRef.current, { kind: FOCUS_TARGET.first });
  });

  useEffect(() => {
    if (goneCount > 0) {
      announceDeletion();
    }
  }, [goneCount]);
}

function entryTextOf({ row, kind, total }: ContractsScreenView, t: Translate): string {
  if (row !== undefined) {
    return t('announce.detail', { title: rowTitle(row, t) });
  }

  return t(kind === CONTRACT_LIST_KIND.edge ? 'announce.list' : 'announce.listMessages', {
    count: total,
  });
}

// `said` is the last announcement before this entry: the entry must not talk over a newer one.
function useEntryNotice(
  { t, view, focus }: ContractsScreenContext,
  phase: ContractsPhaseKind,
  { announce, last, spoken }: Announcer,
): void {
  const { shouldSkipListRef } = focus;
  const place = `${view.selectedKey}|${phase}|${view.level}|${view.row?.key ?? ''}`;
  const [entry, setEntry] = useState({ place: '', said: 0 });

  if (entry.place !== place) {
    setEntry({ place, said: last });
  }

  const announceEntry = useEffectEvent(() => {
    if (phase !== CONTRACTS_PHASE.ready || !view.isLoaded) {
      return;
    }

    if (shouldSkipListRef.current) {
      shouldSkipListRef.current = false;

      return;
    }

    if (spoken() !== entry.said) {
      return;
    }

    announce(entryTextOf(view, t));
  });

  useEffect(() => {
    announceEntry();
  }, [entry]);
}

function useBlockedAgainNotice({
  phase,
  block,
  retryFrom,
  announce,
  t,
  rootRef,
}: BlockedAgainInput): void {
  const handledBlockRef = useRef<ContractsBlock | null>(null);
  const focusRetry = useEffectEvent(() => {
    focusTarget(rootRef.current, { kind: FOCUS_TARGET.retry });
  });

  useEffect(() => {
    if (retryFrom === null || !isBlockedAnew(retryFrom, phase, block)) {
      return;
    }

    if (handledBlockRef.current === block) {
      return;
    }

    handledBlockRef.current = block;
    announce(t('announce.stillBlocked'));
    focusRetry();
  }, [phase, block, retryFrom, announce, t]);
}

/** The effects of the view. Their order is the order they run in: do not move the lines. */
export function useScreenEffects({
  screen,
  store,
  block,
  retryFrom,
  announcer,
  said,
}: ContractsScreenEffectsInput): void {
  const { announcement, announce, announceQuietly, dismiss } = announcer;
  const { t, phase, view, focus } = screen;

  useEscapeBack(() => goBack(screen));
  // Before the next effect: "Contract removed" has to replace "Undone" of the same step.
  useStepsHeard(said, announceQuietly);
  useDeletedNotice(screen, announce);
  useEntryNotice(screen, phase, announcer);
  usePhaseFocus(phase, retryFrom, focus.rootRef);
  useBlockedAgainNotice({ phase, block, retryFrom, announce, t, rootRef: focus.rootRef });
  useStandingAction(store, announcement?.action, dismiss);
  useRequestedFocus(focus, view.selectedKey);
}
