import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DataTableColumn, DataTableRow } from '@/common/types/ui/components/data-table';
import { DataTable } from './data-table';

afterEach(cleanup);

const columns: DataTableColumn[] = [
  { key: 'a', header: 'Field', isMonospace: true },
  { key: 'b', header: 'Type', isMuted: true, width: '120px' },
  { key: 'c', header: 'Actions', isHeaderHidden: true },
  { key: 'd', header: 'Description' },
];
const rows: DataTableRow[] = [
  { key: '1', cells: { a: 'id', b: 'string', c: 'x', d: 'Identifier' } },
  { key: '2', depth: 2, cells: { a: 'city', b: 'string', d: 'City' } },
];

describe('DataTable', () => {
  it('a table with four column headers and an accessible region name', () => {
    render(<DataTable label="Fields" columns={columns} rows={rows} />);
    expect(screen.getAllByRole('columnheader')).toHaveLength(4);
    expect(screen.getByRole('columnheader', { name: 'Type' }).getAttribute('scope')).toBe('col');
    expect(screen.getByRole('region', { name: 'Fields' })).toBeTruthy();
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });

  it('the scroll region is in the tab order and scrolls horizontally', () => {
    render(<DataTable label="Fields" columns={columns} rows={rows} />);
    const region = screen.getByRole('region', { name: 'Fields' });

    expect(region.tabIndex).toBe(0);
    expect(region.className).toContain('overflow-x-auto');
  });

  it('a hidden header stays the accessible name, but is sr-only', () => {
    render(<DataTable label="Fields" columns={columns} rows={rows} />);
    const header = screen.getByRole('columnheader', { name: 'Actions' });

    expect(within(header).getByText('Actions').className).toContain('sr-only');
  });

  it('only the first cell of a row with depth is indented', () => {
    render(<DataTable label="Fields" columns={columns} rows={rows} />);
    const [flat, nested] = screen.getAllByRole('row').slice(1);
    const cells = (row: HTMLElement | undefined) => within(row as HTMLElement).getAllByRole('cell');

    expect(cells(flat)[0]?.getAttribute('style')).toBeNull();
    expect(cells(nested)[0]?.getAttribute('style')).toContain('calc(var(--spacing) * 10.5)');
    expect(cells(nested)[1]?.getAttribute('style')).toBeNull();
  });

  it('column width applies to the header, a missing cell is empty, an empty table does not crash', () => {
    const { unmount } = render(<DataTable label="Fields" columns={columns} rows={rows} />);

    expect(screen.getByRole('columnheader', { name: 'Type' }).getAttribute('style')).toContain(
      '120px',
    );
    expect(
      within(screen.getAllByRole('row')[2] as HTMLElement).getAllByRole('cell')[2]?.textContent,
    ).toBe('');
    unmount();
    render(<DataTable label="Empty" columns={columns} rows={[]} />);
    expect(screen.getAllByRole('row')).toHaveLength(1);
  });
});
