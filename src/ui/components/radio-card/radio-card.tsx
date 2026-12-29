import * as RadixRadioGroup from '@radix-ui/react-radio-group';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { cx, focusRing } from '../styles';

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

// Высокая контрастность (Windows): выбор виден по рамке 2 px и точке. Отступ на 1 px меньше, чтобы
// содержимое не сдвинулось; тень вместо рамки система убирает.
const forcedCard =
  'forced-colors:data-[state=checked]:border-2 forced-colors:data-[state=checked]:p-[calc(--spacing(3)-1px)] forced-colors:data-[state=checked]:enabled:border-[Highlight]! forced-colors:data-[state=checked]:outline-[Highlight] forced-colors:data-[state=checked]:disabled:border-[GrayText]! forced-colors:data-[state=checked]:disabled:opacity-100';
const forcedCircle =
  'forced-colors:group-data-[state=checked]:group-enabled:border-[Highlight] forced-colors:group-data-[state=checked]:group-disabled:border-[GrayText]';
const forcedDot = 'forced-colors:bg-[Highlight] forced-colors:group-disabled:bg-[GrayText]';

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
      className={`group flex w-full cursor-pointer items-start gap-3 rounded-md border border-control bg-field p-3 text-left enabled:hover:border-edge data-[state=checked]:border-accent data-[state=checked]:enabled:hover:border-accent-hover disabled:cursor-not-allowed disabled:opacity-50 ${forcedCard} ${focusRing}`}
    >
      <span
        className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-edge group-data-[state=checked]:border-accent ${forcedCircle}`}
      >
        <RadixRadioGroup.Indicator className={`block size-2 rounded-full bg-accent ${forcedDot}`} />
      </span>
      {/* min-w-0: иначе слово без пробелов раздвигает карточку */}
      <span className="flex min-w-0 flex-col gap-1 break-words">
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

        if (chosen) {
          onValueChange?.(chosen.value);
        }
      }}
      className={cx(
        'flex flex-col gap-2 data-preview-hover:*:border-edge data-preview-focus:*:outline-2',
        className,
      )}
    >
      {options.map((option) => (
        <Card key={option.value} option={option} />
      ))}
    </RadixRadioGroup.Root>
  );
}
