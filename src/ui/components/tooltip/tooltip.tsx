import * as RadixTooltip from '@radix-ui/react-tooltip';
import { useEffect } from 'react';
import type { TooltipProps } from '../../../common/types/ui/tooltip';
import { DOM_EVENT } from '../../../common/constants/shared/dom-event';
import { KEYBOARD_KEY } from '../../../common/constants/shared/keyboard-key';

/**
 * Focus opens a tooltip only when the keyboard walked there (Tab). A focus that something else put
 * there — a dialog giving it back after Esc, a script — would show a tip nobody asked for.
 */
let tabbedIn = false;
let tracking = false;

function trackTab() {
  if (tracking) {
    return;
  }

  tracking = true;
  document.addEventListener(
    DOM_EVENT.keydown,
    (e) => (tabbedIn = e.key === KEYBOARD_KEY.tab),
    true,
  );
  document.addEventListener(DOM_EVENT.keyup, () => (tabbedIn = false), true);
  document.addEventListener(DOM_EVENT.pointerdown, () => (tabbedIn = false), true);
}

const contentClass =
  'z-50 rounded-md border border-border bg-panel px-2 py-1 text-caption text-text';

export function Tooltip({
  content,
  children,
  side = 'top',
  open,
  defaultOpen,
  onOpenChange,
  inline = false,
}: TooltipProps) {
  useEffect(trackTab, []);
  const body = (
    <RadixTooltip.Content side={side} sideOffset={4} className={contentClass}>
      {content}
    </RadixTooltip.Content>
  );

  return (
    <RadixTooltip.Provider delayDuration={300}>
      <RadixTooltip.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
        <RadixTooltip.Trigger
          asChild
          onFocus={(event) => {
            if (!tabbedIn) {
              event.preventDefault();
            }
          }}
        >
          {children}
        </RadixTooltip.Trigger>
        {inline ? body : <RadixTooltip.Portal>{body}</RadixTooltip.Portal>}
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
