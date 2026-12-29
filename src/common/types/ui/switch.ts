import type * as RadixSwitch from '@radix-ui/react-switch';
import type { ComponentProps } from 'react';

export type SwitchSize = 'md' | 'sm';

export interface SwitchProps extends Omit<
  ComponentProps<typeof RadixSwitch.Root>,
  'asChild' | 'children'
> {
  /** `md` is 36x20px (default); `sm` is 30x16px, for the status bar. */
  size?: SwitchSize;
}
