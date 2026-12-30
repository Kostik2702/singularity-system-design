import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Icon, iconNames } from './icon';

const expected = [
  'client',
  'service',
  'database',
  'cache',
  'queue',
  'gateway',
  'external',
  'note',
  'folder',
  'sheet',
  'chevron-down',
  'arrow-left',
  'undo',
  'redo',
  'save',
  'export',
  'plus',
  'minus',
  'settings',
  'check',
  'close',
  'edit',
  'trash',
  'chevron-right',
  'chevron-left',
  'copy',
  'warning',
  'info',
  'contracts',
  'incomplete',
];

afterEach(cleanup);

describe('Icon', () => {
  it('the set of names matches the specified one', () => {
    expect([...iconNames]).toEqual(expected);
  });

  it.each(expected as (typeof iconNames)[number][])(
    '%s: an svg with stroke=currentColor and paths',
    (name) => {
      const { container } = render(<Icon name={name} />);
      const svg = container.querySelector('svg');

      expect(svg?.getAttribute('stroke')).toBe('currentColor');
      expect(svg?.getAttribute('fill')).toBe('none');
      expect(svg?.getAttribute('viewBox')).toBe('0 0 16 16');
      expect(svg?.querySelectorAll('path').length).toBeGreaterThan(0);

      container.querySelectorAll('path').forEach((path) => {
        expect(path.getAttribute('d')?.length).toBeGreaterThan(0);
      });
    },
  );

  it('a decorative icon is hidden from screen readers, with aria-label it is role=img', () => {
    const first = render(<Icon name="plus" />);

    expect(first.container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const second = render(<Icon name="plus" aria-label="Add" />);
    const svg = second.getByRole('img', { name: 'Add' });

    expect(svg.getAttribute('aria-hidden')).toBeNull();
  });

  it('the sm 16 and md 20 sizes: jsdom does no layout, so pinned by the classes and their difference', () => {
    const { container } = render(
      <>
        <Icon name="plus" />
        <Icon name="plus" size="md" />
      </>,
    );
    const [first, second] = container.querySelectorAll('svg');

    expect(first?.classList.contains('size-4')).toBe(true);
    expect(second?.classList.contains('size-5')).toBe(true);
    expect(first?.classList.contains('size-5')).toBe(false);
    expect(second?.classList.contains('size-4')).toBe(false);
  });

  it('the xs size of 12 instead of an override with !: a single size class', () => {
    const { container } = render(<Icon name="check" size="xs" className="text-success" />);
    const svg = container.querySelector('svg');

    expect(svg?.getAttribute('class')).toBe('size-3 shrink-0 text-success');
  });

  it('incomplete is drawn dashed, the others with a solid line', () => {
    const { container } = render(
      <>
        <Icon name="incomplete" />
        <Icon name="warning" />
      </>,
    );

    expect(
      container.querySelector('[data-icon="incomplete"] path')?.getAttribute('stroke-dasharray'),
    ).toBe('2.2 2.2');
    expect(
      container.querySelector('[data-icon="warning"] path')?.getAttribute('stroke-dasharray'),
    ).toBeNull();
  });
});
