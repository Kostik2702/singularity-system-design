import type { ComponentProps } from 'react';
import {
  buttonBaseClass,
  buttonVariantClass,
  type ButtonRadius,
  type ButtonVariant,
} from '../button/button';
import { Icon, type IconName } from '../icon';
import { cx } from '../styles';

export type IconButtonProps = Omit<ComponentProps<'button'>, 'aria-label' | 'children'> & {
  /** Подпись обязательна: у кнопки нет видимого текста. */
  'aria-label': string;
  icon: IconName;
  /** Сторона квадрата в пикселях: 30 (control-sm) или 24 (control-xs). */
  size?: 30 | 24;
  variant?: ButtonVariant;
  radius?: ButtonRadius;
};

const sizeClass = { 30: 'size-control-sm', 24: 'size-control-xs' } as const;

export function IconButton({
  icon,
  size = 30,
  variant = 'quiet',
  radius = 'md',
  type = 'button',
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      {...rest}
      className={cx(
        buttonBaseClass(radius),
        sizeClass[size],
        buttonVariantClass[variant],
        className,
      )}
    >
      <Icon name={icon} />
    </button>
  );
}
