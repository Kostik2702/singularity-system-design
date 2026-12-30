import type * as RadixRadioGroup from '@radix-ui/react-radio-group';
import type { ReactNode, ComponentProps } from 'react';

export interface RadioCardOption<Value extends string = string> {
  value: Value;
  title: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  'data-testid'?: string;
}

export interface RadioCardProps<Value extends string = string> extends Omit<
  ComponentProps<typeof RadixRadioGroup.Root>,
  'asChild' | 'children' | 'value' | 'defaultValue' | 'onValueChange'
> {
  options: RadioCardOption<Value>[];
  value?: Value;
  defaultValue?: Value;
  onValueChange?: (value: Value) => void;
}

export interface RadioCardItemProps {
  option: RadioCardOption;
}
