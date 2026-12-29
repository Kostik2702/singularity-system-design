import type { ComponentProps } from 'react';
import type { ButtonVariant, ButtonRadius } from './button';
import type { IconName } from './icon';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'aria-label' | 'children'> {
  /** Подпись обязательна: у кнопки нет видимого текста. */
  'aria-label': string;
  icon: IconName;
  /** Сторона квадрата в пикселях: 30 (control-sm) или 24 (control-xs). */
  size?: 30 | 24;
  variant?: ButtonVariant;
  radius?: ButtonRadius;
}
