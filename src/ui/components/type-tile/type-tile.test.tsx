import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TypeTile } from './type-tile';

afterEach(cleanup);

describe('TypeTile', () => {
  it('рисует значок один раз, цвет и подложка берутся из токена', () => {
    const { container } = render(<TypeTile colorToken="type-db" icon="database" size="xs" />);

    expect(container.querySelectorAll('svg[data-icon="database"]')).toHaveLength(1);
    const tile = container.firstElementChild as HTMLElement;

    expect(tile.style.color).toBe('var(--color-type-db)');
    expect(tile.style.backgroundColor).toBe(
      'color-mix(in srgb, var(--color-type-db) 15%, transparent)',
    );
  });

  it.each([
    ['xs', 'grid size-control-xs shrink-0 place-items-center rounded-sm'],
    ['sm', 'grid size-node-icon shrink-0 place-items-center rounded-md'],
    ['md', 'grid size-control-md shrink-0 place-items-center rounded-md'],
  ] as const)('размер %s: классы плитки', (size, expected) => {
    const { container, unmount } = render(<TypeTile colorToken="x" icon="note" size={size} />);

    expect((container.firstElementChild as HTMLElement).className).toBe(expected);
    unmount();
  });
});
