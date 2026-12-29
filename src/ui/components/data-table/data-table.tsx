import type { DataTableProps } from '@/common/types/ui/data-table';
import { cx, focusRing } from '@/ui/components/styles';
import { DataTableRowView } from './data-table-row';

/**
 * Таблица с заголовками колонок в обёртке с горизонтальной прокруткой. Обёртка получает фокус
 * (tabIndex=0), чтобы прокручивать её с клавиатуры. Тексты приходят пропсами.
 */
export function DataTable({ label, columns, rows, className }: DataTableProps) {
  return (
    // relative: скрытые подписи sr-only отсчитываются от обёртки, иначе они растягивают то, что вокруг таблицы.
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cx(
        `relative overflow-x-auto rounded-md border border-border ${focusRing}`,
        className,
      )}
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
            <DataTableRowView key={row.key} row={row} columns={columns} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
