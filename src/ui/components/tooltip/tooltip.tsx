import * as RadixTooltip from '@radix-ui/react-tooltip';
import type { ComponentProps, ReactElement, ReactNode } from 'react';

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
  const body = (
    <RadixTooltip.Content side={side} sideOffset={4} className={contentClass}>
      {content}
    </RadixTooltip.Content>
  );
  return (
    <RadixTooltip.Provider delayDuration={300}>
      <RadixTooltip.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        {inline ? body : <RadixTooltip.Portal>{body}</RadixTooltip.Portal>}
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
