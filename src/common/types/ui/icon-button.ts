import type { ComponentProps } from 'react';
import type { ButtonVariant, ButtonRadius } from './button';
import type { IconName } from './icon';

export type IconButtonSizePx = 30 | 24;

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'aria-label' | 'children'> {
  /** Required: the button has no visible text. */
  'aria-label': string;
  icon: IconName;
  /** 30 is `control-sm`, 24 is `control-xs`. */
  size?: IconButtonSizePx;
  variant?: ButtonVariant;
  radius?: ButtonRadius;
}
