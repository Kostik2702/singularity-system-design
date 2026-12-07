import type { ComponentProps } from 'react';

export type ButtonVariant = 'primary' | 'default' | 'quiet' | 'danger';

/**
 * Состояния hover и focus-visible дублируются атрибутами data-preview-hover / data-preview-focus:
 * галерея ставит их без мыши и клавиатуры.
 */
export const focusRing =
  'outline-accent outline-offset-1 focus-visible:outline-2 data-preview-focus:outline-2';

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

export const buttonBaseClass = `inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-body disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`;

export type ButtonProps = ComponentProps<'button'> & {
  variant?: ButtonVariant;
};

export function Button({ variant = 'default', type = 'button', className, ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      {...rest}
      className={`${buttonBaseClass} h-control-sm gap-2 px-3 ${buttonVariantClass[variant]}${className ? ` ${className}` : ''}`}
    />
  );
}
