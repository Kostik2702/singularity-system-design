import * as RadixRadioGroup from '@radix-ui/react-radio-group';
import type { RadioCardProps } from '@/common/types/ui/components/radio-card';
import { joinClassNames } from '@/ui/components/styles';
import { RadioCardItem } from './radio-card-item';

export function RadioCard<Value extends string = string>({
  options,
  onValueChange,
  className,
  ...rest
}: RadioCardProps<Value>) {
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
      className={joinClassNames(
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
