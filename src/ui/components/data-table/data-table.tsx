import type { ReactNode } from 'react';
import { cx, focusRing } from '../styles';

export type DataTableColumn = {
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
};

export type DataTableRow = {
  key: string;
  /** Уровень вложенности первой колонки: отступ 16px на уровень. */
  depth?: number;
  /** Содержимое ячеек по ключу колонки. */
  cells: Record<string, ReactNode>;
};

export type DataTableProps = {
  /** Доступное имя таблицы и области прокрутки. */
  label: string;
  columns: DataTableColumn[];
  rows: DataTableRow[];
  className?: string;
};

/** Базовый отступ ячейки 10px (px-2.5); уровень вложенности добавляет по 16px (4 шага сетки). */
const BASE_STEPS = 2.5;
const DEPTH_STEPS = 4;

/**
 * Таблица с заголовками колонок в обёртке с горизонтальной прокруткой. Обёртка получает фокус
 * (tabIndex=0), чтобы прокручивать её с клавиатуры. Тексты приходят пропсами.
 */
export function DataTable({ label, columns, rows, className }: DataTableProps) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cx(`overflow-x-auto rounded-md border border-border ${focusRing}`, className)}
    >
      <table className="w-full border-collapse text-body">
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                style={column.width ? { width: column.width } : undefined}
                className="border-b border-border bg-field px-2.5 py-1.5 text-left text-caption font-semibold text-muted"
              >
                {column.headerHidden ? (
                  <span className="sr-only">{column.header}</span>
                ) : (
                  column.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-b border-border last:border-b-0">
              {columns.map((column, index) => (
                <td
                  key={column.key}
                  style={
                    index === 0 && row.depth
                      ? {
                          paddingInlineStart: `calc(var(--spacing) * ${BASE_STEPS + row.depth * DEPTH_STEPS})`,
                        }
                      : undefined
                  }
                  className={cx(
                    'px-2.5 py-1.5 align-top',
                    column.mono && 'font-mono text-mono',
                    column.muted && 'text-muted',
                  )}
                >
                  {row.cells[column.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
