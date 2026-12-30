import type {
  ButtonVariant,
  ButtonRadius,
  ButtonSize,
  ButtonProps,
  ButtonSizeClasses,
} from '@/common/types/ui/components/button';
import { joinClassNames, focusRing } from '@/ui/components/styles';

/** A button under `aria-disabled` keeps the focus and looks like a `disabled` one: no hover colours either. */
export const buttonVariantClass: Record<ButtonVariant, string> = {
  primary:
    'bg-accent font-semibold text-on-accent border border-transparent enabled:not-aria-disabled:hover:bg-accent-hover not-aria-disabled:data-preview-hover:bg-accent-hover',
  default:
    'bg-field text-text border border-border enabled:not-aria-disabled:hover:bg-node enabled:not-aria-disabled:hover:border-edge not-aria-disabled:data-preview-hover:bg-node not-aria-disabled:data-preview-hover:border-edge',
  quiet:
    'bg-transparent text-muted border border-transparent enabled:not-aria-disabled:hover:bg-field enabled:not-aria-disabled:hover:text-text not-aria-disabled:data-preview-hover:bg-field not-aria-disabled:data-preview-hover:text-text',
  danger:
    'bg-transparent text-danger border border-danger enabled:not-aria-disabled:hover:bg-field not-aria-disabled:data-preview-hover:bg-field',
};

const radiusClass: Record<ButtonRadius, string> = { md: 'rounded-md', sm: 'rounded-sm' };

const buttonSize: Record<ButtonSize, ButtonSizeClasses> = {
  sm: { box: 'h-control-sm gap-2 px-3', text: 'text-body' },
  xs: { box: 'h-control-xs gap-2 px-2', text: 'text-caption' },
};

export function buttonBaseClass(radius: ButtonRadius = 'md', text = 'text-body') {
  return `inline-flex shrink-0 cursor-pointer items-center justify-center ${radiusClass[radius]} ${text} disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 ${focusRing}`;
}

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
      className={joinClassNames(
        buttonBaseClass(radius, buttonSize[size].text),
        buttonSize[size].box,
        buttonVariantClass[variant],
        className,
      )}
    />
  );
}
