import * as RadixRadioGroup from '@radix-ui/react-radio-group';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { focusRing } from '../styles';

export type RadioCardOption<V extends string = string> = {
  value: V;
  title: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  'data-testid'?: string;
};

export type RadioCardProps<V extends string = string> = Omit<
  ComponentProps<typeof RadixRadioGroup.Root>,
  'asChild' | 'children' | 'value' | 'defaultValue' | 'onValueChange'
> & {
  options: RadioCardOption<V>[];
  value?: V;
  defaultValue?: V;
  onValueChange?: (value: V) => void;
};

function Card({ option }: { option: RadioCardOption }) {
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  return (
    <RadixRadioGroup.Item
      value={option.value}
      disabled={option.disabled}
      data-testid={option['data-testid']}
      aria-labelledby={titleId}
      aria-describedby={option.description ? descriptionId : undefined}
      className={`group flex w-full cursor-pointer items-start gap-3 rounded-md border border-border bg-field p-3 text-left enabled:hover:border-edge data-[state=checked]:border-accent data-[state=checked]:enabled:hover:border-accent-hover disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`}
    >
      <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-edge group-data-[state=checked]:border-accent">
        <RadixRadioGroup.Indicator className="block size-2 rounded-full bg-accent" />
      </span>
      <span className="flex flex-col gap-1">
        <span id={titleId} className="text-body font-semibold text-text">
          {option.title}
        </span>
        {option.description ? (
          <span id={descriptionId} className="text-caption text-muted">
            {option.description}
          </span>
        ) : null}
      </span>
    </RadixRadioGroup.Item>
  );
}

/**
 * Вариант с заголовком и пояснением: radiogroup, каждая карточка - radio с именем из заголовка
 * и описанием из пояснения. Подписей нет, весь текст приходит снаружи.
 */
export function RadioCard<V extends string = string>({
  options,
  onValueChange,
  className,
  ...rest
}: RadioCardProps<V>) {
  return (
    <RadixRadioGroup.Root
      {...rest}
      onValueChange={(value) => {
        // Radix gives a plain string; the option with that value carries the narrowed type
        const chosen = options.find((option) => option.value === value);
        if (chosen) onValueChange?.(chosen.value);
      }}
      // A template literal, not cx(): written this way the Tailwind scanner does not emit the
      // data-preview-focus rule, and the gallery snapshots are taken without it (see SSD-235 report).
      className={`flex flex-col gap-2 data-preview-hover:*:border-edge data-preview-focus:*:outline-2${className ? ` ${className}` : ''}`}
    >
      {options.map((option) => (
        <Card key={option.value} option={option} />
      ))}
    </RadixRadioGroup.Root>
  );
}
