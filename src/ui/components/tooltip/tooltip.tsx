import * as RadixTooltip from '@radix-ui/react-tooltip';
import { useEffect, type FocusEvent } from 'react';
import type { TooltipProps } from '@/common/types/ui/components/tooltip';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';

/**
 * Focus opens a tooltip only when the keyboard walked there (Tab). A focus that something else put
 * there — a dialog giving it back after Esc, a script — would show a tip nobody asked for.
 */
let hasTabbedIn = false;
let isTracking = false;

function trackTab() {
  if (isTracking) {
    return;
  }

  isTracking = true;
  document.addEventListener(DOM_EVENT.keydown, noteKey, true);
  document.addEventListener(DOM_EVENT.keyup, forgetTab, true);
  document.addEventListener(DOM_EVENT.pointerdown, forgetTab, true);
}

function noteKey(event: KeyboardEvent) {
  hasTabbedIn = event.key === KEYBOARD_KEY.tab;
}

function forgetTab() {
  hasTabbedIn = false;
}

const SIDE_OFFSET_PX = 4;
const OPEN_DELAY_MS = 300;

const contentClass =
  'z-50 rounded-md border border-border bg-panel px-2 py-1 text-caption text-text';

export function Tooltip({
  content,
  children,
  side = 'top',
  open,
  defaultOpen,
  onOpenChange,
  isInline = false,
}: TooltipProps) {
  useEffect(trackTab, []);

  function handleFocus(event: FocusEvent) {
    if (!hasTabbedIn) {
      event.preventDefault();
    }
  }

  const body = (
    <RadixTooltip.Content side={side} sideOffset={SIDE_OFFSET_PX} className={contentClass}>
      {content}
    </RadixTooltip.Content>
  );

  return (
    <RadixTooltip.Provider delayDuration={OPEN_DELAY_MS}>
      <RadixTooltip.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
        <RadixTooltip.Trigger asChild onFocus={handleFocus}>
          {children}
        </RadixTooltip.Trigger>
        {isInline ? body : <RadixTooltip.Portal>{body}</RadixTooltip.Portal>}
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
