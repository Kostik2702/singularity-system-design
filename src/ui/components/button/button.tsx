import type { ComponentProps } from 'react';
import { cx, focusRing } from '../styles';

export type ButtonVariant = 'primary' | 'default' | 'quiet' | 'danger';
/** sm - 30px (по умолчанию), xs - 24px с мелким текстом (строка состояния). */
export type ButtonSize = 'sm' | 'xs';
export type ButtonRadius = 'md' | 'sm';

export const buttonVariantClass: Record<ButtonVariant, string> = {
  primary:
    'bg-accent font-semibold text-on-accent border border-transparent enabled:hover:bg-accent-hover data-preview-hover:bg-accent-hover',
  default:
    'bg-field text-text border border-border enabled:hover:bg-node enabled:hover:border-edge data-preview-hover:bg-node data-preview-hover:border-edge',
  quiet:
    'bg-transparent text-muted border border-transparent enabled:hover:bg-field enabled:hover:text-text data-preview-hover:bg-field data-preview-hover:text-text',
  danger:
    'bg-transparent text-danger border border-danger enabled:hover:bg-field data-preview-hover:bg-field',
};

const radiusClass: Record<ButtonRadius, string> = { md: 'rounded-md', sm: 'rounded-sm' };

const buttonSize: Record<ButtonSize, { box: string; text: string }> = {
  sm: { box: 'h-control-sm gap-2 px-3', text: 'text-body' },
  xs: { box: 'h-control-xs gap-2 px-2', text: 'text-caption' },
};

export const buttonBaseClass = (radius: ButtonRadius = 'md', text = 'text-body') =>
  `inline-flex shrink-0 cursor-pointer items-center justify-center ${radiusClass[radius]} ${text} disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`;

export type ButtonProps = ComponentProps<'button'> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  radius?: ButtonRadius;
};

export function Button({
  variant = 'default',
  size = 'sm',
  radius = 'md',
  type = 'button',
  className,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      {...rest}
      className={cx(
        buttonBaseClass(radius, buttonSize[size].text),
        buttonSize[size].box,
        buttonVariantClass[variant],
        className,
      )}
    />
  );
}
