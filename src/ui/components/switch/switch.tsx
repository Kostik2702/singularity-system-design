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
// High contrast (Windows) paints the track and the thumb as the window background: system colours
// bring them back. The frame is an inward outline of ::before, so nothing moves or shrinks.
// `!` beats the ordinary hover fills.
const forcedTrack =
  'forced-colors:relative forced-colors:bg-[Canvas]! forced-colors:data-[state=checked]:enabled:bg-[Highlight]! forced-colors:disabled:opacity-100 forced-colors:before:absolute forced-colors:before:inset-0 forced-colors:before:rounded-full forced-colors:before:outline-1 forced-colors:before:-outline-offset-1 forced-colors:before:outline-[ButtonText] forced-colors:data-[state=checked]:enabled:before:outline-[Highlight] forced-colors:disabled:before:outline-[GrayText]';
const forcedThumb =
  'forced-colors:bg-[ButtonText] forced-colors:data-[state=checked]:not-data-disabled:bg-[HighlightText] forced-colors:data-disabled:bg-[GrayText]';
const thumbSize: Record<SwitchSize, string> = {
  md: 'size-4 data-[state=checked]:translate-x-4.5',
  sm: 'size-3 data-[state=checked]:translate-x-4',
};

/**
 * Подписи нет: имя даёт aria-label / aria-labelledby или внешний <label for>.
 * Остальные атрибуты (id, disabled, data-*, ref, className) попадают на кнопку role=switch.
 */
export function Switch({ size = 'md', className, onKeyDown, ...rest }: SwitchProps) {
  return (
    <RadixSwitch.Root
      {...rest}
      onKeyDown={(event) => {
        onKeyDown?.(event);

        // one held Enter toggles once (SSD-921); the space toggles on release by itself
        if (event.repeat && event.key === 'Enter') {
          event.preventDefault();
        }
      }}
      className={cx(
        `inline-flex ${trackSize[size]}${hitArea[size]} shrink-0 cursor-pointer items-center rounded-full bg-border enabled:hover:bg-edge data-[state=checked]:bg-accent data-[state=checked]:enabled:hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50 data-preview-hover:bg-edge data-[state=checked]:data-preview-hover:bg-accent-hover ${offFrame} ${forcedTrack} ${focusRing}`,
        className,
      )}
    >
      <RadixSwitch.Thumb
        className={`block ${thumbSize[size]} translate-x-0.5 rounded-full bg-muted transition-transform data-[state=checked]:bg-on-accent ${forcedThumb}`}
      />
    </RadixSwitch.Root>
  );
}
