import { memo } from 'react';
import type {
  DataTableColumn,
  DataTableRow,
  DataTableRowViewProps,
} from '@/common/types/ui/data-table';
import { cx } from '@/ui/components/styles';

/** Базовый отступ ячейки 10px (px-2.5); уровень вложенности добавляет по 16px (4 шага сетки). */
const BASE_STEPS = 2.5;
const DEPTH_STEPS = 4;

function sameHeading(a: DataTableColumn, b: DataTableColumn): boolean {
  return a.key === b.key && a.header === b.header && a.headerHidden === b.headerHidden;
}

function sameLook(a: DataTableColumn, b: DataTableColumn): boolean {
  return a.width === b.width && a.mono === b.mono && a.muted === b.muted;
}

function sameColumn(a: DataTableColumn, b: DataTableColumn | undefined): boolean {
  return b !== undefined && sameHeading(a, b) && sameLook(a, b);
}

/** Столбцы приходят новым массивом на каждую отрисовку таблицы: равными считаются по содержимому. */
function sameColumns(a: DataTableColumn[], b: DataTableColumn[]): boolean {
  return a === b || (a.length === b.length && a.every((column, i) => sameColumn(column, b[i])));
}

/** Ячейки равны, когда те же узлы по ссылке: вызывающий отдаёт прежние элементы там, где данные не менялись. */
function sameCells(a: DataTableRow['cells'], b: DataTableRow['cells']): boolean {
  if (a === b) {
    return true;
  }

  const keys = Object.keys(a);

  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}

function sameRow(a: DataTableRow, b: DataTableRow): boolean {
  return a.key === b.key && a.depth === b.depth && sameCells(a.cells, b.cells);
}

/** Строка таблицы: перерисовывается, только если изменились её данные или столбцы (нажатие в одной строке не трогает остальные). */
export const DataTableRowView = memo(
  function DataTableRowView({ row, columns }: DataTableRowViewProps) {
    return (
      <tr className="border-b border-border last:border-b-0">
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
    );
  },
  (a, b) => sameRow(a.row, b.row) && sameColumns(a.columns, b.columns),
);
