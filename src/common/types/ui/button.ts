import type { ComponentProps } from 'react';

export type ButtonVariant = 'primary' | 'default' | 'quiet' | 'danger';

/** sm - 30px (по умолчанию), xs - 24px с мелким текстом (строка состояния). */
export type ButtonSize = 'sm' | 'xs';

export type ButtonRadius = 'md' | 'sm';

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  radius?: ButtonRadius;
}

/** The classes of one size of a button: of its box and of its text. */
export interface ButtonSizeClasses {
  box: string;
  text: string;
}
