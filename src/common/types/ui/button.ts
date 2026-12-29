import type { ComponentProps } from 'react';

export type ButtonVariant = 'primary' | 'default' | 'quiet' | 'danger';

/** `sm` is 30px high (default); `xs` is 24px with small text, for the status bar. */
export type ButtonSize = 'sm' | 'xs';

export type ButtonRadius = 'md' | 'sm';

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  radius?: ButtonRadius;
}

export interface ButtonSizeClasses {
  box: string;
  text: string;
}
