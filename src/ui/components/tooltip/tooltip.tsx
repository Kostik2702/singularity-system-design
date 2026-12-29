import * as RadixTooltip from '@radix-ui/react-tooltip';
import { useEffect, type ComponentProps, type ReactElement, type ReactNode } from 'react';

export type TooltipProps = {
  /** Текст подсказки приходит снаружи. */
  content: ReactNode;
  /** Элемент, к которому относится подсказка; должен принимать ref (кнопка, значок-кнопка). */
  children: ReactElement;
  side?: ComponentProps<typeof RadixTooltip.Content>['side'];
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Только для галереи: подсказка рисуется на месте, без портала. */
  inline?: boolean;
};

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
  document.addEventListener('keydown', (e) => (tabbedIn = e.key === 'Tab'), true);
  document.addEventListener('keyup', () => (tabbedIn = false), true);
  document.addEventListener('pointerdown', () => (tabbedIn = false), true);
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
