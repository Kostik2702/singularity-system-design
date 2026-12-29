import type * as RadixSwitch from '@radix-ui/react-switch';
import type { ComponentProps } from 'react';

export type SwitchSize = 'md' | 'sm';

export interface SwitchProps extends Omit<
  ComponentProps<typeof RadixSwitch.Root>,
  'asChild' | 'children'
> {
  /** md - 36x20 (по умолчанию), sm - 30x16 (строка состояния). */
  size?: SwitchSize;
}
