import type { IconButtonProps } from '../../../common/types/ui/icon-button';
import { buttonBaseClass, buttonVariantClass } from '../button/button';
import { Icon } from '../icon';
import { cx } from '../styles';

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
