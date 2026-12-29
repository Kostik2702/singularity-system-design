import type { ComponentProps } from 'react';
import { cx, focusRing } from '../styles';

export type ListItemProps = ComponentProps<'button'> & {
  selected?: boolean;
  /** md - фиксированная высота control-md; auto - по содержимому (многострочная строка). */
  size?: 'md' | 'auto';
};

const sizeClass = { md: 'h-control-md', auto: 'min-h-control-md py-2' } as const;

const normalClass =
  'text-muted enabled:hover:bg-field enabled:hover:text-text data-preview-hover:bg-field data-preview-hover:text-text';
const selectedClass =
  'bg-accent/15 font-semibold text-text enabled:hover:bg-accent/20 data-preview-hover:bg-accent/20';

// Высокая контрастность (Windows): заливка выбранного. Без `forced-color-adjust: none` под буквами подложка
// цвета окна; `!` сильнее правил наведения. Всё внутри остаётся в цветах темы и красится само.
const forcedSelected =
  'forced-colors:enabled:forced-color-adjust-none forced-colors:enabled:bg-[Highlight]! forced-colors:enabled:text-[HighlightText]! forced-colors:enabled:outline-[Highlight]';

/**
 * Выбранный элемент отмечен aria-current="true": это текущий элемент набора. aria-selected
 * допустим только у ролей option / tab / row и т. п., а здесь обычная кнопка.
 */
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
      className={cx(
        `flex ${sizeClass[size]} w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-body disabled:cursor-not-allowed disabled:opacity-50 ${selected ? `${selectedClass} ${forcedSelected}` : normalClass} ${focusRing}`,
        className,
      )}
    />
  );
}
