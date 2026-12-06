import * as RadixRadioGroup from '@radix-ui/react-radio-group';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { focusRing } from '../button/button';

export type RadioCardOption = {
  value: string;
  title: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
};

export type RadioCardProps = Omit<
  ComponentProps<typeof RadixRadioGroup.Root>,
  'asChild' | 'children'
> & {
  options: RadioCardOption[];
};

function Card({ option }: { option: RadioCardOption }) {
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  return (
    <RadixRadioGroup.Item
      value={option.value}
      disabled={option.disabled}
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
export function RadioCard({ options, className, ...rest }: RadioCardProps) {
  return (
    <RadixRadioGroup.Root
      {...rest}
      className={`flex flex-col gap-2 data-preview-hover:*:border-edge data-preview-focus:*:outline-2${className ? ` ${className}` : ''}`}
    >
      {options.map((option) => (
        <Card key={option.value} option={option} />
      ))}
    </RadixRadioGroup.Root>
  );
}
