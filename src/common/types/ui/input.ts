import type { ComponentProps, ReactNode } from 'react';

export type InputProps = Omit<ComponentProps<'input'>, 'children'> & {
  /** Подпись поля: рендерится настоящим <label for>. */
  label: ReactNode;
  /** Подпись остаётся в DOM как доступное имя, но скрыта с экрана (sr-only): для ячейки таблицы. */
  hideLabel?: boolean;
};
