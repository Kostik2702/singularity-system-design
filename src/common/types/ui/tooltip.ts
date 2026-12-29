import type * as RadixTooltip from '@radix-ui/react-tooltip';
import type { ReactNode, ReactElement, ComponentProps } from 'react';

export interface TooltipProps {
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
}
