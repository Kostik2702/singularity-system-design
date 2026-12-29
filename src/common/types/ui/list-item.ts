import type { ComponentProps } from 'react';

export interface ListItemProps extends ComponentProps<'button'> {
  selected?: boolean;
  /** `md` has the fixed height `control-md`; `auto` follows the content, for a multi-line row. */
  size?: 'md' | 'auto';
}
