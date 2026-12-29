import type { ReactNode, ComponentProps } from 'react';

export interface SelectOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

export interface SelectProps extends Omit<
  ComponentProps<'button'>,
  'value' | 'defaultValue' | 'children' | 'dir' | 'onChange'
> {
  /** Подпись поля: рендерится настоящим <label for>, связанным с кнопкой-триггером. */
  label: ReactNode;
  /** Подпись остаётся в DOM как доступное имя, но скрыта с экрана (sr-only): для ячейки таблицы. */
  hideLabel?: boolean;
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: ReactNode;
  /** Только для галереи: открывает список сразу. */
  defaultOpen?: boolean;
  /** Подпись над списком (top, по умолчанию) или слева в колонке 160px (start). */
  labelPlacement?: 'top' | 'start';
  /** Ширина кнопки и списка: на всю ширину (fill, по умолчанию) или 220px (fixed). */
  triggerWidth?: 'fill' | 'fixed';
}
