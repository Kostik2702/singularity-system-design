import type { ComponentProps, ReactNode } from 'react';

export interface TextareaProps extends Omit<ComponentProps<'textarea'>, 'children'> {
  /** Подпись поля: рендерится настоящим <label for>. */
  label: ReactNode;
  /** Подпись остаётся в DOM как доступное имя, но скрыта с экрана (sr-only): для ячейки таблицы. */
  hideLabel?: boolean;
  /**
   * Высота по тексту, без ручки размера и внутренней прокрутки; минимум - одна строка в 32px. Только с управляемым
   * `value`: по нему строится копия. Классы шрифта из `className` копия не получает.
   */
  autoGrow?: boolean;
}
