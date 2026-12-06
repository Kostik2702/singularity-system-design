import * as RadixRadioGroup from '@radix-ui/react-radio-group';
import type { ComponentProps, ReactNode } from 'react';
import { focusRing } from '../button/button';

export type SegmentedOption = { value: string; label: ReactNode; disabled?: boolean };

export type SegmentedControlProps = Omit<
  ComponentProps<typeof RadixRadioGroup.Root>,
  'asChild' | 'children'
> & {
  options: SegmentedOption[];
};

/**
 * Один из нескольких: radiogroup с radio-сегментами, стрелки двигают выбор.
 * Имя группы задаётся aria-label / aria-labelledby. data-preview-hover / data-preview-focus
 * на корне показывают состояния в галерее без мыши.
 */
export function SegmentedControl({ options, className, ...rest }: SegmentedControlProps) {
  return (
    <RadixRadioGroup.Root
      {...rest}
      className={`inline-flex gap-0.5 rounded-md border border-border bg-field p-0.5 data-preview-hover:border-edge data-preview-focus:outline-2 data-preview-focus:outline-offset-1 data-preview-focus:outline-accent${className ? ` ${className}` : ''}`}
    >
      {options.map((option) => (
        <RadixRadioGroup.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          className={`inline-flex h-control-xs cursor-pointer items-center justify-center rounded-sm px-3 text-body text-muted enabled:hover:text-text data-[state=checked]:bg-accent data-[state=checked]:font-semibold data-[state=checked]:text-on-accent data-[state=checked]:enabled:hover:text-on-accent disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`}
        >
          {option.label}
        </RadixRadioGroup.Item>
      ))}
    </RadixRadioGroup.Root>
  );
}
