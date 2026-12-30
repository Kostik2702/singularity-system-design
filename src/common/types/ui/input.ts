import type { ComponentProps, ReactNode } from 'react';

export type InputProps = Omit<ComponentProps<'input'>, 'children'> & InputLabelProps;

/** A `type`, not an `interface`: `InputProps` has to stay readable as a record of its properties. */
export interface InputLabelProps {
  /** Rendered as a real `<label for>`. */
  label: ReactNode;
  /** Keeps the label as the accessible name but hides it on screen (`sr-only`), for a table cell. */
  isLabelHidden?: boolean;
}
