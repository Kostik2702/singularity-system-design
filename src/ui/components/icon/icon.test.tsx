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
];

afterEach(cleanup);

describe('Icon', () => {
  it('набор имён совпадает с тикетом', () => {
    expect([...iconNames]).toEqual(expected);
  });

  it.each(expected as (typeof iconNames)[number][])(
    '%s: svg со stroke=currentColor и контурами',
    (name) => {
      const { container } = render(<Icon name={name} />);
      const svg = container.querySelector('svg');
      expect(svg?.getAttribute('stroke')).toBe('currentColor');
      expect(svg?.getAttribute('fill')).toBe('none');
      expect(svg?.getAttribute('viewBox')).toBe('0 0 16 16');
      expect(svg?.querySelectorAll('path').length).toBeGreaterThan(0);
      container.querySelectorAll('path').forEach((p) => {
        expect(p.getAttribute('d')?.length).toBeGreaterThan(0);
      });
    },
  );

  it('декоративный скрыт от скринридера, с aria-label - role=img', () => {
    const a = render(<Icon name="plus" />);
    expect(a.container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const b = render(<Icon name="plus" aria-label="Add" />);
    const svg = b.getByRole('img', { name: 'Add' });
    expect(svg.getAttribute('aria-hidden')).toBeNull();
  });

  it('размеры sm и md - классы на токенах', () => {
    const { container } = render(
      <>
        <Icon name="plus" />
        <Icon name="plus" size="md" />
      </>,
    );
    const [a, b] = container.querySelectorAll('svg');
    expect(a?.getAttribute('class')).toContain('size-4');
    expect(b?.getAttribute('class')).toContain('size-5');
  });
});
