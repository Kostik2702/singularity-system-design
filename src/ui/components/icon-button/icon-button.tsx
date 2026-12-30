import type { IconButtonProps } from '@/common/types/ui/components/icon-button';
import { buttonBaseClass, buttonVariantClass } from '@/ui/components/button/button';
import { Icon } from '@/ui/components/icon';
import { joinClassNames } from '@/ui/components/styles';
import { CONTROL_SIZE_PX } from './size';

const sizeClass = {
  [CONTROL_SIZE_PX.sm]: 'size-control-sm',
  [CONTROL_SIZE_PX.xs]: 'size-control-xs',
} as const;

export function IconButton({
  icon,
  size = CONTROL_SIZE_PX.sm,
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
      className={joinClassNames(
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
