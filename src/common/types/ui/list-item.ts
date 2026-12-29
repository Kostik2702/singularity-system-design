import type { ComponentProps } from 'react';

export type ListItemProps = ComponentProps<'button'> & {
  selected?: boolean;
  /** md - фиксированная высота control-md; auto - по содержимому (многострочная строка). */
  size?: 'md' | 'auto';
};
