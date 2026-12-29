import type * as RadixRadioGroup from '@radix-ui/react-radio-group';
import type { ReactNode, ComponentProps } from 'react';

export interface SegmentedOption<V extends string = string> {
  value: V;
  label: ReactNode;
  disabled?: boolean;
  'data-testid'?: string;
}

export interface SegmentedControlProps<V extends string = string> extends Omit<
  ComponentProps<typeof RadixRadioGroup.Root>,
  'asChild' | 'children' | 'value' | 'defaultValue' | 'onValueChange'
> {
  options: SegmentedOption<V>[];
  value?: V;
  defaultValue?: V;
  onValueChange?: (value: V) => void;
}
