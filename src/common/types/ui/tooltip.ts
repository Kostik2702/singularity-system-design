import type * as RadixTooltip from '@radix-ui/react-tooltip';
import type { ReactNode, ReactElement, ComponentProps } from 'react';

export interface TooltipProps {
  content: ReactNode;
  /** Must accept a `ref`. */
  children: ReactElement;
  side?: ComponentProps<typeof RadixTooltip.Content>['side'];
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Gallery only: drawn in place, without a portal. */
  isInline?: boolean;
}
