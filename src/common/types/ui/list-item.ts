import type { ComponentProps } from 'react';

export interface ListItemProps extends ComponentProps<'button'> {
  selected?: boolean;
  /** md - фиксированная высота control-md; auto - по содержимому (многострочная строка). */
  size?: 'md' | 'auto';
}
