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

      container.querySelectorAll('path').forEach((path) => {
        expect(path.getAttribute('d')?.length).toBeGreaterThan(0);
      });
    },
  );

  it('декоративный скрыт от скринридера, с aria-label - role=img', () => {
    const first = render(<Icon name="plus" />);

    expect(first.container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const second = render(<Icon name="plus" aria-label="Add" />);
    const svg = second.getByRole('img', { name: 'Add' });

    expect(svg.getAttribute('aria-hidden')).toBeNull();
  });

  it('размеры sm (16) и md (20): jsdom не считает вёрстку, закреплено классами и их различием', () => {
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

  it('размер xs (12) вместо переопределения с !: один класс размера', () => {
    const { container } = render(<Icon name="check" size="xs" className="text-success" />);
    const svg = container.querySelector('svg');

    expect(svg?.getAttribute('class')).toBe('size-3 shrink-0 text-success');
  });

  it('incomplete рисуется пунктиром, остальные сплошной линией', () => {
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
