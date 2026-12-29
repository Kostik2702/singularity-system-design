import * as RadixRadioGroup from '@radix-ui/react-radio-group';
import type { ComponentProps, ReactNode } from 'react';
import { cx, focusRing } from '../styles';

export type SegmentedOption<V extends string = string> = {
  value: V;
  label: ReactNode;
  disabled?: boolean;
  'data-testid'?: string;
};

export type SegmentedControlProps<V extends string = string> = Omit<
  ComponentProps<typeof RadixRadioGroup.Root>,
  'asChild' | 'children' | 'value' | 'defaultValue' | 'onValueChange'
> & {
  options: SegmentedOption<V>[];
  value?: V;
  defaultValue?: V;
  onValueChange?: (value: V) => void;
};

// Высокая контрастность (Windows) убирает фон, которым показан выбор. Без `forced-color-adjust: none`
// система кладёт под буквы подложку цвета окна, и на заливке их не видно. `!` сильнее правил наведения.
// Недоступный выбранный: без заливки, рамка по краю (фокуса он не получает, outline свободен).
const forcedChosen =
  'forced-colors:data-[state=checked]:enabled:forced-color-adjust-none forced-colors:data-[state=checked]:enabled:bg-[Highlight]! forced-colors:data-[state=checked]:enabled:text-[HighlightText]! forced-colors:data-[state=checked]:enabled:outline-[Highlight] forced-colors:data-[state=checked]:disabled:opacity-100 forced-colors:data-[state=checked]:disabled:outline-1 forced-colors:data-[state=checked]:disabled:-outline-offset-1 forced-colors:data-[state=checked]:disabled:outline-[GrayText]';

/**
 * Один из нескольких: radiogroup с radio-сегментами, стрелки двигают выбор.
 * Имя группы задаётся aria-label / aria-labelledby. data-preview-hover / data-preview-focus
 * на корне показывают состояния в галерее без мыши.
 */
export function SegmentedControl<V extends string = string>({
  options,
  onValueChange,
  className,
  ...rest
}: SegmentedControlProps<V>) {
  return (
    <RadixRadioGroup.Root
      {...rest}
      onValueChange={(value) => {
        // Radix gives a plain string; the option with that value carries the narrowed type
        const chosen = options.find((option) => option.value === value);

        if (chosen) {
          onValueChange?.(chosen.value);
        }
      }}
      className={cx(
        'inline-flex gap-0.5 rounded-md border border-control bg-field p-0.5 data-preview-hover:border-edge data-preview-focus:outline-2 data-preview-focus:outline-offset-1 data-preview-focus:outline-accent',
        className,
      )}
    >
      {options.map((option) => (
        <RadixRadioGroup.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          data-testid={option['data-testid']}
          className={`inline-flex h-control-xs cursor-pointer items-center justify-center rounded-sm px-3 text-body text-muted enabled:hover:text-text data-[state=checked]:bg-accent data-[state=checked]:font-semibold data-[state=checked]:text-on-accent data-[state=checked]:enabled:hover:text-on-accent disabled:cursor-not-allowed disabled:opacity-50 ${forcedChosen} ${focusRing}`}
        >
          {option.label}
        </RadixRadioGroup.Item>
      ))}
    </RadixRadioGroup.Root>
  );
}
