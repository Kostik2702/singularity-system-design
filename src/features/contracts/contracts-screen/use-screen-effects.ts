import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ContractsBlock } from '../../../common/types/editor/store';
import type { Announcer } from '../../../common/types/features/contracts/announcer';
import type {
  BlockedAgainInput,
  ContractsScreenContext,
  ContractsScreenEffectsInput,
  ContractsScreenView,
} from '../../../common/types/features/contracts/contracts-screen';
import type { ContractsPhaseKind } from '../../../common/types/features/contracts/slice';
import type { Translate } from '../../../common/types/features/contracts/translate';
import { CONTRACTS_PHASE } from '../../../common/constants/editor/contracts-phase';
import { FOCUS_TARGET } from '../../../common/constants/features/focus-target';
import { CONTRACT_LIST_KIND } from '../../../common/constants/features/contract-list-kind';
import { rowTitle } from '../contract-row';
import { useStandingAction, useStepsHeard } from '../status-line';
import { goBack } from './navigation';
import { isBlockedAnew } from './use-retry';
import { focusTarget, useEscapeBack, usePhaseFocus, useRequestedFocus } from './use-view-focus';

function useDeletedNotice(
  { t, view, focus }: ContractsScreenContext,
  announce: Announcer['announce'],
): void {
  const { goneCount } = view;
  const { rootRef, shouldSkipListRef } = focus;
  // FR-27: контракт исчез не кнопкой детали: «Контракт удалён» вместо объявления списка.
  // an effect event: a change of the language is not another deletion (SSD-900)
  const announceDeletion = useEffectEvent(() => {
    shouldSkipListRef.current = true;
    announce(t('announce.deleted'));

    // исчезновение - не возврат: список с начала
    if (rootRef.current !== null) {
      rootRef.current.scrollTop = 0;
    }

    focusTarget(rootRef.current, { k: FOCUS_TARGET.first });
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

// Номер последнего объявления на момент входа: всё, что объявлено позже, вход не затирает (SSD-808, G-22).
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

// «Повторить» кончилось той же или другой причиной (ux.md §2.5).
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
    focusTarget(rootRef.current, { k: FOCUS_TARGET.retry });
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
  // раньше следующего эффекта: «Контракт удалён» заменяет «Отменено» того же шага (SSD-808, G-13)
  useStepsHeard(said, announceQuietly);
  useDeletedNotice(screen, announce);
  useEntryNotice(screen, phase, announcer);
  usePhaseFocus(phase, retryFrom, focus.rootRef);
  useBlockedAgainNotice({ phase, block, retryFrom, announce, t, rootRef: focus.rootRef });
  useStandingAction(store, announcement?.action, dismiss);
  useRequestedFocus(focus, view.selectedKey);
}
