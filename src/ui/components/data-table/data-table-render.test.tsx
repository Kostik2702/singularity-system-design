import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataTableColumn, DataTableRow } from '@/common/types/ui/components/data-table';
import { DataTable } from './data-table';

/**
 * A fake devtools hook counts by name the components with work in each commit; it must exist before react-dom loads
 * (`vi.hoisted`). A `memo` function gives two fibers, and both count as renders of a row.
 */
const census = vi.hoisted(() => {
  const state = { isOn: false, counts: new Map<string, number>() };

  interface Fiber {
    tag: number;
    flags: number;
    child: Fiber | null;
    sibling: Fiber | null;
    alternate: Fiber | null;
    type: unknown;
    elementType: unknown;
  }
  const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
  const PERFORMED_WORK = 1;
  const isRendered = (fiber: Fiber, { isMounted }: { isMounted: boolean }) =>
    COMPONENT_TAGS.has(fiber.tag) && (isMounted || (fiber.flags & PERFORMED_WORK) !== 0);
  const nameOf = (fiber: Fiber): string => {
    const type = (fiber.elementType ?? fiber.type) as {
      name?: string;
      type?: { name?: string };
    } | null;

    return type?.name || type?.type?.name || '(anon)';
  };

  const walk = (first: Fiber | null, { isFresh }: { isFresh: boolean }): void => {
    for (let fiber = first; fiber !== null; fiber = fiber.sibling) {
      const previous = fiber.alternate;
      const isMounted = isFresh || previous === null;

      if (isRendered(fiber, { isMounted })) {
        const name = nameOf(fiber);

        state.counts.set(name, (state.counts.get(name) ?? 0) + 1);
      }

      if (!isMounted && previous !== null && fiber.child === previous.child) {
        continue;
      }

      walk(fiber.child, { isFresh: isMounted });
    }
  };

  (globalThis as Record<string, unknown>)['__REACT_DEVTOOLS_GLOBAL_HOOK__'] = {
    supportsFiber: true,
    renderers: new Map(),
    checkDCE() {},
    inject: () => 1,
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id: number, root: { current: Fiber }) {
      if (state.isOn) {
        walk(root.current.child, { isFresh: false });
      }
    },
  };

  return state;
});

afterEach(cleanup);

const ROWS = 50;

function columns(): DataTableColumn[] {
  return [
    { key: 'a', header: 'Field' },
    { key: 'b', header: 'Type', width: '120px' },
  ];
}

/** Cell nodes of a row: while the row is unchanged they are the same elements, as with a caller that keeps them. */
function cellsOf(index: number, label = `v${index}`): DataTableRow['cells'] {
  return {
    a: <span data-testid={`a${index}`}>{label}</span>,
    b: `t${index}`,
  };
}

function rendersOfRows() {
  return census.counts.get('DataTableRowView') ?? 0;
}

function update(rerender: () => void) {
  census.counts.clear();
  census.isOn = true;
  rerender();
  census.isOn = false;
}

describe('DataTable: перерисовка строк (NFR-06)', () => {
  it('правка ячеек одной строки из пятидесяти перерисовывает одну строку', () => {
    const cells = Array.from({ length: ROWS }, (_, index) => cellsOf(index));
    const build = (): DataTableRow[] =>
      cells.map((cell, index) => ({ key: `r${index}`, cells: cell }));
    const { rerender } = render(<DataTable label="Fields" columns={columns()} rows={build()} />);

    expect(screen.getAllByRole('row')).toHaveLength(ROWS + 1);

    cells[7] = cellsOf(7, 'edited');
    update(() => rerender(<DataTable label="Fields" columns={columns()} rows={build()} />));

    expect(rendersOfRows()).toBeLessThanOrEqual(2); // One row is two fibers
    expect(rendersOfRows()).toBeGreaterThan(0);
    expect(screen.getByTestId('a7').textContent).toBe('edited');
    expect(screen.getByTestId('a8').textContent).toBe('v8');
  });

  it('новые узлы ячеек или другие столбцы перерисовывают строки: поведение прежнее', () => {
    const rows = (suffix: string): DataTableRow[] =>
      Array.from({ length: 5 }, (_, index) => ({
        key: `r${index}`,
        cells: cellsOf(index, `${suffix}${index}`),
      }));
    const { rerender } = render(<DataTable label="Fields" columns={columns()} rows={rows('x')} />);

    update(() => rerender(<DataTable label="Fields" columns={columns()} rows={rows('y')} />));
    expect(rendersOfRows()).toBeGreaterThanOrEqual(10);
    expect(screen.getByTestId('a3').textContent).toBe('y3');

    const wider = [
      { key: 'a', header: 'Field' },
      { key: 'b', header: 'Type', width: '200px' },
    ];
    const same = rows('y');
    const { rerender: again } = render(<DataTable label="L" columns={columns()} rows={same} />);

    update(() => again(<DataTable label="L" columns={wider} rows={same} />));
    expect(rendersOfRows()).toBeGreaterThanOrEqual(10);
  });

  it('смена глубины и ключа строки доходит до разметки', () => {
    const shared = cellsOf(1);
    const { rerender } = render(
      <DataTable label="L" columns={columns()} rows={[{ key: 'k', cells: shared }]} />,
    );

    expect(screen.getAllByRole('cell')[0]?.getAttribute('style')).toBeNull();
    rerender(
      <DataTable label="L" columns={columns()} rows={[{ key: 'k', depth: 2, cells: shared }]} />,
    );
    expect(screen.getAllByRole('cell')[0]?.getAttribute('style')).toContain('10.5');
  });

  it('строки без изменений не перерисовываются, пока таблица получает те же данные (контроль счётчика)', () => {
    const cells = Array.from({ length: 3 }, (_, index) => cellsOf(index));
    const rows: DataTableRow[] = cells.map((cell, index) => ({ key: `r${index}`, cells: cell }));
    const { rerender } = render(<DataTable label="L" columns={columns()} rows={rows} />);

    update(() => rerender(<DataTable label="L" columns={columns()} rows={[...rows]} />));
    expect(rendersOfRows()).toBe(0);
  });
});
