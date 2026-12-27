import * as RadixSwitch from '@radix-ui/react-switch';
import type { ComponentProps } from 'react';
import { cx, focusRing } from '../styles';

export type SwitchSize = 'md' | 'sm';

export type SwitchProps = Omit<ComponentProps<typeof RadixSwitch.Root>, 'asChild' | 'children'> & {
  /** md - 36x20 (по умолчанию), sm - 30x16 (строка состояния). */
  size?: SwitchSize;
};

const trackSize: Record<SwitchSize, string> = { md: 'h-5 w-9', sm: 'h-4 w-7.5' };
// 16 + 2 * 4 = 24 px: the invisible hit area of sm (WCAG 2.5.8); width is not extended.
const hitArea: Record<SwitchSize, string> = {
  md: '',
  sm: ' relative after:absolute after:inset-x-0 after:-inset-y-1',
};
// An inset shadow, not a border: a 1px border would move the thumb and shrink the sm hit area.
const offFrame =
  'data-[state=unchecked]:inset-ring data-[state=unchecked]:inset-ring-control data-[state=unchecked]:enabled:hover:inset-ring-edge data-[state=unchecked]:data-preview-hover:inset-ring-edge';
const thumbSize: Record<SwitchSize, string> = {
  md: 'size-4 data-[state=checked]:translate-x-4.5',
  sm: 'size-3 data-[state=checked]:translate-x-4',
};

/**
 * Подписи нет: имя даёт aria-label / aria-labelledby или внешний <label for>.
 * Остальные атрибуты (id, disabled, data-*, ref, className) попадают на кнопку role=switch.
 */
export function Switch({ size = 'md', className, ...rest }: SwitchProps) {
  return (
    <RadixSwitch.Root
      {...rest}
      className={cx(
        `inline-flex ${trackSize[size]}${hitArea[size]} shrink-0 cursor-pointer items-center rounded-full bg-border enabled:hover:bg-edge data-[state=checked]:bg-accent data-[state=checked]:enabled:hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50 data-preview-hover:bg-edge data-[state=checked]:data-preview-hover:bg-accent-hover ${offFrame} ${focusRing}`,
        className,
      )}
    >
      <RadixSwitch.Thumb
        className={`block ${thumbSize[size]} translate-x-0.5 rounded-full bg-muted transition-transform data-[state=checked]:bg-on-accent`}
      />
    </RadixSwitch.Root>
  );
}
