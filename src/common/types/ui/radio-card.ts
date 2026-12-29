import type * as RadixRadioGroup from '@radix-ui/react-radio-group';
import type { ReactNode, ComponentProps } from 'react';

export interface RadioCardOption<V extends string = string> {
  value: V;
  title: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  'data-testid'?: string;
}

export interface RadioCardProps<V extends string = string> extends Omit<
  ComponentProps<typeof RadixRadioGroup.Root>,
  'asChild' | 'children' | 'value' | 'defaultValue' | 'onValueChange'
> {
  options: RadioCardOption<V>[];
  value?: V;
  defaultValue?: V;
  onValueChange?: (value: V) => void;
}

export interface RadioCardItemProps {
  option: RadioCardOption;
}
