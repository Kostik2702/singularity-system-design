import { memo } from 'react';
import type {
  DataTableColumn,
  DataTableRow,
  DataTableRowViewProps,
} from '@/common/types/ui/components/data-table';
import { joinClassNames } from '@/ui/components/styles';

/** 10px is `px-2.5`; each level of nesting adds 16px, four steps of the grid. */
const BASE_STEPS = 2.5;
const DEPTH_STEPS = 4;

function isSameHeading(left: DataTableColumn, right: DataTableColumn): boolean {
  return (
    left.key === right.key &&
    left.header === right.header &&
    left.isHeaderHidden === right.isHeaderHidden
  );
}

function isSameLook(left: DataTableColumn, right: DataTableColumn): boolean {
  return (
    left.width === right.width &&
    left.isMonospace === right.isMonospace &&
    left.isMuted === right.isMuted
  );
}

function isSameColumn(left: DataTableColumn, right: DataTableColumn | undefined): boolean {
  return right !== undefined && isSameHeading(left, right) && isSameLook(left, right);
}

/** Columns are a new array on every render of the table, so they are compared by content. */
function hasSameColumns(left: DataTableColumn[], right: DataTableColumn[]): boolean {
  return (
    left === right ||
    (left.length === right.length && left.every((column, i) => isSameColumn(column, right[i])))
  );
}

/** Compared by reference: the caller keeps the same elements where the data is unchanged. */
function hasSameCells(left: DataTableRow['cells'], right: DataTableRow['cells']): boolean {
  if (left === right) {
    return true;
  }

  const keys = Object.keys(left);

  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.is(left[key], right[key]))
  );
}

function isSameRow(left: DataTableRow, right: DataTableRow): boolean {
  return (
    left.key === right.key && left.depth === right.depth && hasSameCells(left.cells, right.cells)
  );
}

/** Memoised so that a key press in one row does not redraw the others. */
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
            className={joinClassNames(
              'px-2.5 py-1.5 align-top',
              column.isMonospace && 'font-mono text-mono',
              column.isMuted && 'text-muted',
            )}
          >
            {row.cells[column.key]}
          </td>
        ))}
      </tr>
    );
  },
  (previous, next) =>
    isSameRow(previous.row, next.row) && hasSameColumns(previous.columns, next.columns),
);
