import type * as RadixRadioGroup from '@radix-ui/react-radio-group';
import type { ReactNode, ComponentProps } from 'react';

export interface SegmentedOption<Value extends string = string> {
  value: Value;
  label: ReactNode;
  disabled?: boolean;
  'data-testid'?: string;
}

export interface SegmentedControlProps<Value extends string = string> extends Omit<
  ComponentProps<typeof RadixRadioGroup.Root>,
  'asChild' | 'children' | 'value' | 'defaultValue' | 'onValueChange'
> {
  options: SegmentedOption<Value>[];
  value?: Value;
  defaultValue?: Value;
  onValueChange?: (value: Value) => void;
}
