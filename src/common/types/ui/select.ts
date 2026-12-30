import type { ReactNode, ComponentProps } from 'react';

export interface SelectOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

export interface SelectProps extends Omit<
  ComponentProps<'button'>,
  'value' | 'defaultValue' | 'children' | 'dir' | 'onChange'
> {
  /** Rendered as a real `<label for>` tied to the trigger button. */
  label: ReactNode;
  /** Keeps the label as the accessible name but hides it on screen (`sr-only`), for a table cell. */
  isLabelHidden?: boolean;
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: ReactNode;
  /** Gallery only: the list starts open. */
  defaultOpen?: boolean;
  /** `top` (default) puts the label above; `start` puts it in a 160px column on the left. */
  labelPlacement?: 'top' | 'start';
  /** Width of the button and of the list: `fill` (default) takes all of it, `fixed` is 220px. */
  triggerWidth?: 'fill' | 'fixed';
}
