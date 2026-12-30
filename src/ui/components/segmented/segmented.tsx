import * as RadixRadioGroup from '@radix-ui/react-radio-group';
import type { SegmentedControlProps } from '@/common/types/ui/components/segmented';
import { joinClassNames, focusRing } from '@/ui/components/styles';

// Windows high contrast removes the fill that shows the choice: without `forced-color-adjust: none`
// the text gets a window-coloured backplate. `!` beats hover; a disabled choice has a border, no
// fill.
const forcedChosen =
  'forced-colors:data-[state=checked]:enabled:forced-color-adjust-none forced-colors:data-[state=checked]:enabled:bg-[Highlight]! forced-colors:data-[state=checked]:enabled:text-[HighlightText]! forced-colors:data-[state=checked]:enabled:outline-[Highlight] forced-colors:data-[state=checked]:disabled:opacity-100 forced-colors:data-[state=checked]:disabled:outline-1 forced-colors:data-[state=checked]:disabled:-outline-offset-1 forced-colors:data-[state=checked]:disabled:outline-[GrayText]';

/** The group has no caption: name it with `aria-label` or `aria-labelledby`. */
export function SegmentedControl<Value extends string = string>({
  options,
  onValueChange,
  className,
  ...rest
}: SegmentedControlProps<Value>) {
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
