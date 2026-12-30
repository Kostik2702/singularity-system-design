import type { DataTableProps } from '@/common/types/ui/components/data-table';
import { joinClassNames, focusRing } from '@/ui/components/styles';
import { DataTableRowView } from './data-table-row';

/** The scrolling wrapper takes the focus, so that the keyboard can scroll it. */
export function DataTable({ label, columns, rows, className }: DataTableProps) {
  return (
    // `relative`: hidden `sr-only` captions are placed by the wrapper, or they stretch its parent
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={joinClassNames(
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
                {column.isHeaderHidden ? (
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
