import type { ComponentProps, ReactNode } from 'react';

export interface TextareaProps extends Omit<ComponentProps<'textarea'>, 'children'> {
  /** Rendered as a real `<label for>`. */
  label: ReactNode;
  /** Keeps the label as the accessible name but hides it on screen (`sr-only`), for a table cell. */
  isLabelHidden?: boolean;
  /**
   * Height follows the text: no resize handle, no inner scroll, 32px at least. Needs a controlled
   * `value`: a mirror copy is built from it, and the copy does not get the font classes of `className`.
   */
  shouldAutoGrow?: boolean;
}
