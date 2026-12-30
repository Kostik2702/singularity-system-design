import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import type { AnnouncementAction } from '@/common/types/features/contracts/announcer';
import type {
  ContractSelectionPlaces,
  ContractsRetryOrigin,
  ContractsScreenContext,
  ContractsViewFocus,
} from '@/common/types/features/contracts/contracts-screen';
import type { FocusTarget } from '@/common/types/features/contracts/focus';
import type { ContractsPhaseKind } from '@/common/types/features/contracts/slice';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { FOCUS_TARGET } from '@/common/constants/features/contracts/focus-target';
import { CONTRACTS_LEVEL } from '@/common/constants/features/contracts/contracts-level';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';
import { backTarget, isEscapeTaken, findTarget, returnToList } from '@/features/contracts/focus';
import { useLostFocus } from '@/features/contracts/status-line';

function initialFocus(phase: ContractsPhaseKind): FocusTarget {
  if (phase === CONTRACTS_PHASE.ready) {
    return { kind: FOCUS_TARGET.first };
  }

  if (phase === CONTRACTS_PHASE.blocked) {
    return { kind: FOCUS_TARGET.panel };
  }

  return { kind: FOCUS_TARGET.back };
}

export function useViewFocus(phase: ContractsPhaseKind): ContractsViewFocus {
  const rootRef = useRef<HTMLDivElement>(null);
  const [focusRequest, requestFocus] = useState<FocusTarget>(initialFocus(phase));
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
      if (event.key !== KEYBOARD_KEY.escape || isEscapeTaken(event)) {
        return;
      }

      event.preventDefault();
      backEvent();
    }

    document.addEventListener(DOM_EVENT.keydown, handleKeyDown);

    return () => document.removeEventListener(DOM_EVENT.keydown, handleKeyDown);
  }, []);
}

function isFocusUntouched(): boolean {
  const active = document.activeElement;

  if (active === null || active === document.body) {
    return true;
  }

  return active instanceof HTMLElement && active.dataset['focus'] === FOCUS_TARGET.back;
}

// A new phase moves the focus only if the reader has not moved it, or if "Retry" caused it.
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
      focusTarget(rootRef.current, { kind: FOCUS_TARGET.first });
    } else if (phase === CONTRACTS_PHASE.blocked) {
      const wanted = retryFrom === null ? FOCUS_TARGET.panel : FOCUS_TARGET.retry;

      focusTarget(rootRef.current, { kind: wanted });
    }
  });

  useEffect(() => {
    followPhase();
  }, [phase, retryFrom]);
}

// A request lives for one render: a target that appears later would steal focus from typing.
export function useRequestedFocus(focus: ContractsViewFocus, selectedKey: string): void {
  const { rootRef, placesRef, focusRequest } = focus;
  const runRequest = useEffectEvent(() => {
    const root = rootRef.current;

    if (focusRequest.isReturn !== true || root === null) {
      return focusTarget(root, focusRequest);
    }

    const places = placesRef.current;

    return returnToList(root, places?.key === selectedKey ? places : null, focusRequest);
  });

  useEffect(() => runRequest(), [focusRequest]);
}

// The announcement is gone together with the button that had the focus.
export function useAnnouncementFocus({
  view,
  focus,
  visible,
}: ContractsScreenContext): (lost: AnnouncementAction) => void {
  return useLostFocus((lost) => {
    if (view.level === CONTRACTS_LEVEL.detail) {
      return focusTarget(focus.rootRef.current, { kind: FOCUS_TARGET.detail });
    }

    focusTarget(focus.rootRef.current, backTarget(visible?.rows ?? [], lost.restores));
  });
}
