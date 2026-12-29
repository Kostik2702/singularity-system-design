import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import type { AnnouncementAction } from '../../../common/types/features/contracts/announcer';
import type {
  ContractSelectionPlaces,
  ContractsRetryOrigin,
  ContractsScreenContext,
  ContractsViewFocus,
} from '../../../common/types/features/contracts/contracts-screen';
import type { FocusTarget } from '../../../common/types/features/contracts/focus';
import type { ContractsPhaseKind } from '../../../common/types/features/contracts/slice';
import { CONTRACTS_PHASE } from '../../../common/constants/editor/contracts-phase';
import { FOCUS_TARGET } from '../../../common/constants/features/focus-target';
import { CONTRACTS_LEVEL } from '../../../common/constants/features/contracts-level';
import { KEYBOARD_KEY } from '../../../common/constants/shared/keyboard-key';
import { DOM_EVENT } from '../../../common/constants/shared/dom-event';
import { backTarget, escapeBelongsElsewhere, findTarget, returnToList } from '../focus';
import { useLostFocus } from '../status-line';

/** Куда встаёт фокус, когда вид открылся. */
function initialFocus(phase: ContractsPhaseKind): FocusTarget {
  if (phase === CONTRACTS_PHASE.ready) {
    return { k: FOCUS_TARGET.first };
  }

  if (phase === CONTRACTS_PHASE.blocked) {
    return { k: FOCUS_TARGET.panel };
  }

  return { k: FOCUS_TARGET.back };
}

export function useViewFocus(phase: ContractsPhaseKind): ContractsViewFocus {
  const rootRef = useRef<HTMLDivElement>(null);
  const [focusRequest, requestFocus] = useState<FocusTarget>(initialFocus(phase));
  // FR-24: где стоял список выборки перед уходом в деталь
  const placesRef = useRef<ContractSelectionPlaces | null>(null);
  const shouldSkipListRef = useRef(false);

  return { rootRef, placesRef, shouldSkipListRef, focusRequest, requestFocus };
}

export function focusTarget(root: HTMLElement | null, target: FocusTarget): void {
  const element = root === null ? null : findTarget(root, target);

  element?.focus();
  element?.scrollIntoView?.({ block: 'nearest' });
}

export function useEscapeBack(back: () => void): void {
  const backEvent = useEffectEvent(back);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== KEYBOARD_KEY.escape || escapeBelongsElsewhere(event)) {
        return;
      }

      event.preventDefault();
      backEvent();
    }

    document.addEventListener(DOM_EVENT.keydown, handleKeyDown);

    return () => document.removeEventListener(DOM_EVENT.keydown, handleKeyDown);
  }, []);
}

/** The reader has not moved the focus from where the view put it. */
function isFocusUntouched(): boolean {
  const active = document.activeElement;

  if (active === null || active === document.body) {
    return true;
  }

  return active instanceof HTMLElement && active.dataset['focus'] === FOCUS_TARGET.back;
}

// Фаза сменилась: фокус по FR-119 и ux.md §2.5, если человек его не сдвинул (или идёт «Повторить»).
export function usePhaseFocus(
  phase: ContractsPhaseKind,
  retryFrom: ContractsRetryOrigin | null,
  rootRef: RefObject<HTMLDivElement | null>,
): void {
  const previousPhaseRef = useRef(phase);
  const followPhase = useEffectEvent(() => {
    const was = previousPhaseRef.current;

    previousPhaseRef.current = phase;

    if (was === phase) {
      return;
    }

    if (retryFrom === null && !isFocusUntouched()) {
      return;
    }

    if (phase === CONTRACTS_PHASE.ready) {
      focusTarget(rootRef.current, { k: FOCUS_TARGET.first });
    } else if (phase === CONTRACTS_PHASE.blocked) {
      const wanted = retryFrom === null ? FOCUS_TARGET.panel : FOCUS_TARGET.retry;

      focusTarget(rootRef.current, { k: wanted });
    }
  });

  useEffect(() => {
    followPhase();
  }, [phase, retryFrom]);
}

// Запрос живёт одну отрисовку: цель, которая появится позже, увела бы фокус у печатающего (SSD-800).
export function useRequestedFocus(focus: ContractsViewFocus, selectedKey: string): void {
  const { rootRef, placesRef, focusRequest } = focus;
  const runRequest = useEffectEvent(() => {
    const root = rootRef.current;

    if (focusRequest.returns !== true || root === null) {
      return focusTarget(root, focusRequest);
    }

    const places = placesRef.current;

    // место другой выборки не переносится
    return returnToList(root, places?.key === selectedKey ? places : null, focusRequest);
  });

  useEffect(() => runRequest(), [focusRequest]);
}

// FR-6: объявление исчезло вместе с кнопкой, на которой стоял фокус (SSD-808, G-12)
export function useAnnouncementFocus({
  view,
  focus,
  visible,
}: ContractsScreenContext): (lost: AnnouncementAction) => void {
  return useLostFocus((lost) => {
    if (view.level === CONTRACTS_LEVEL.detail) {
      return focusTarget(focus.rootRef.current, { k: FOCUS_TARGET.detail });
    }

    focusTarget(focus.rootRef.current, backTarget(visible?.rows ?? [], lost.restores));
  });
}
