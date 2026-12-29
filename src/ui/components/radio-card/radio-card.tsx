import * as RadixRadioGroup from '@radix-ui/react-radio-group';
import type { RadioCardProps } from '@/common/types/ui/radio-card';
import { cx } from '@/ui/components/styles';
import { RadioCardItem } from './radio-card-item';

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
  function handleValueChange(value: string) {
    // Radix gives a plain string; the option with that value carries the narrowed type
    const chosen = options.find((option) => option.value === value);

    if (chosen) {
      onValueChange?.(chosen.value);
    }
  }

  return (
    <RadixRadioGroup.Root
      {...rest}
      onValueChange={handleValueChange}
      className={cx(
        'flex flex-col gap-2 data-preview-hover:*:border-edge data-preview-focus:*:outline-2',
        className,
      )}
    >
      {options.map((option) => (
        <RadioCardItem key={option.value} option={option} />
      ))}
    </RadixRadioGroup.Root>
  );
}
