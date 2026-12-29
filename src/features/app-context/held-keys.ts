import { useLayoutEffect } from 'react';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';

/**
 * One press of Enter or space is one action: auto-repeat acts only on the element focused then.
 * An element, not `focusin`: React gives the focus back by itself when it reorders rows.
 * See docs/code/ui-components.md
 */
let pressedOn: EventTarget | null = null; // `null`: the guard did not see the press begin
const down = new Set<string>();
let holders = 0;

function onKey(event: KeyboardEvent): void {
  const { key } = event;

  if (key !== KEYBOARD_KEY.enter && key !== KEYBOARD_KEY.space) {
    return;
  }

  if (event.type === DOM_EVENT.keyup) {
    down.delete(key);

    if (!holders && !down.size) {
      release();
    }

    return;
  }

  if (!event.repeat) {
    pressedOn = event.target;

    if (!holders) {
      // a new press after leaving the screen: the page never got the release
      return release();
    }
  } else if (!event.isComposing && event.target !== pressedOn) {
    event.preventDefault();
    event.stopPropagation();
  }

  down.add(key);
}

function release(): void {
  document.removeEventListener(DOM_EVENT.keydown, onKey, true);
  document.removeEventListener(DOM_EVENT.keyup, onKey, true);
  pressedOn = null;
  down.clear();
}

/** Active while held; after the last holder leaves with a key down, until the release. */
export function useHeldKeyGuard(): void {
  useLayoutEffect(() => {
    holders += 1;
    // the same listener is not added twice
    document.addEventListener(DOM_EVENT.keydown, onKey, true);
    document.addEventListener(DOM_EVENT.keyup, onKey, true);

    return () => {
      holders -= 1;

      if (!holders && !down.size) {
        release();
      }
    };
  }, []);
}
