import type { ComponentProps } from 'react';
import type { ButtonVariant, ButtonRadius } from './button';
import type { IconName } from './icon';

export type IconButtonSizePx = 30 | 24;

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'aria-label' | 'children'> {
  /** Подпись обязательна: у кнопки нет видимого текста. */
  'aria-label': string;
  icon: IconName;
  /** Сторона квадрата в пикселях: 30 (control-sm) или 24 (control-xs). */
  size?: IconButtonSizePx;
  variant?: ButtonVariant;
  radius?: ButtonRadius;
}
