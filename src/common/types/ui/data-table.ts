import type { ReactNode } from 'react';

export interface DataTableColumn {
  key: string;
  header: ReactNode;
  /** Заголовок остаётся для ассистивных технологий, но скрыт с экрана (колонка действий). */
  headerHidden?: boolean;
  /** CSS-ширина колонки (например, '120px'); без неё колонка делит остаток. */
  width?: string;
  /** Моно-шрифт ячеек колонки (имена и типы полей). */
  mono?: boolean;
  /** Приглушённый цвет текста ячеек колонки (описания). */
  muted?: boolean;
}

export interface DataTableRow {
  key: string;
  /** Уровень вложенности первой колонки: отступ 16px на уровень. */
  depth?: number;
  /** Содержимое ячеек по ключу колонки. */
  cells: Record<string, ReactNode>;
}

export interface DataTableProps {
  /** Доступное имя таблицы и области прокрутки. */
  label: string;
  columns: DataTableColumn[];
  rows: DataTableRow[];
  className?: string;
}

export interface DataTableRowViewProps {
  row: DataTableRow;
  columns: DataTableColumn[];
}
