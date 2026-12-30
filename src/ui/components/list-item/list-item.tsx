import type { ListItemProps } from '@/common/types/ui/components/list-item';
import { joinClassNames, focusRing } from '@/ui/components/styles';

const sizeClass = { md: 'h-control-md', auto: 'min-h-control-md py-2' } as const;

const normalClass =
  'text-muted enabled:hover:bg-field enabled:hover:text-text data-preview-hover:bg-field data-preview-hover:text-text';
const selectedClass =
  'bg-accent/15 font-semibold text-text enabled:hover:bg-accent/20 data-preview-hover:bg-accent/20';

// Windows high contrast: without `forced-color-adjust: none` the text gets a window-coloured
// backplate. `!` beats the hover rules; everything inside keeps the theme colours and paints
// itself.
const forcedSelected =
  'forced-colors:enabled:forced-color-adjust-none forced-colors:enabled:bg-[Highlight]! forced-colors:enabled:text-[HighlightText]! forced-colors:enabled:outline-[Highlight]';

/** `aria-current`, not `aria-selected`: that one is only for roles such as option, tab or row. */
export function ListItem({
  selected = false,
  size = 'md',
  type = 'button',
  className,
  ...rest
}: ListItemProps) {
  return (
    <button
      type={type}
      aria-current={selected ? 'true' : undefined}
      {...rest}
      className={joinClassNames(
        `flex ${sizeClass[size]} w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-body disabled:cursor-not-allowed disabled:opacity-50 ${selected ? `${selectedClass} ${forcedSelected}` : normalClass} ${focusRing}`,
        className,
      )}
    />
  );
}
