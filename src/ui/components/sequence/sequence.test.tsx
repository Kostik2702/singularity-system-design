import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SequenceLane, SequenceStep } from '@/common/types/ui/components/sequence';
import { Sequence } from './sequence';

afterEach(cleanup);

const lanes: SequenceLane[] = [
  { key: 'a', head: <b>Client</b> },
  { key: 'b', head: <b>Server</b> },
  { key: 'c', head: <b>DB</b> },
];
const steps: SequenceStep[] = [
  {
    key: '1',
    from: 0,
    to: 1,
    label: 'POST /x',
    caption: 'body',
    screenReaderLabel: 'Client → Server:',
  },
  { key: '2', from: 2, to: 0, label: '200', isDashed: true },
];

describe('Sequence', () => {
  it('full: lane headers, lifelines, a caption under the arrow', () => {
    const { container } = render(<Sequence label="Flow" lanes={lanes} steps={steps} />);

    expect(screen.getByText('Client')).toBeTruthy();
    expect(screen.getByText('DB')).toBeTruthy();
    expect(container.querySelectorAll('i')).toHaveLength(3);
    expect(screen.getByText('body')).toBeTruthy();
    expect(container.firstElementChild?.getAttribute('data-mode')).toBe('full');
  });

  it('compact: no headers, lifelines or caption under the arrow, lane width 0', () => {
    const { container } = render(
      <Sequence mode="compact" label="Flow" lanes={lanes} steps={steps} />,
    );

    expect(screen.queryByText('Client')).toBeNull();
    expect(container.querySelectorAll('i')).toHaveLength(0);
    expect(screen.queryByText('body')).toBeNull();
    expect((container.firstElementChild as HTMLElement).style.getPropertyValue('--lw')).toBe('0px');
    expect(screen.getByText('POST /x').className).toContain('truncate');
  });

  it('steps are a list with an accessible name, the screen reader text comes before the label', () => {
    render(<Sequence label="Flow" lanes={lanes} steps={steps} />);
    const list = screen.getByRole('list', { name: 'Flow' });
    const items = within(list).getAllByRole('listitem');

    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain('Client → Server:');
    expect(items[0]?.textContent).toContain('POST /x');
  });

  it('a step spans columns from the lower lane to the higher one regardless of direction', () => {
    render(<Sequence label="Flow" lanes={lanes} steps={steps} />);
    const [one, two] = screen.getAllByRole('listitem');

    expect((one as HTMLElement).style.gridColumn).toBe('1 / 4');
    expect((two as HTMLElement).style.gridColumn).toBe('1 / 6');
    expect((two as HTMLElement).style.gridRow).toBe('2');
  });

  it('a right-to-left direction draws the arrowhead on the left, only dashed is dashed', () => {
    render(<Sequence label="Flow" lanes={lanes} steps={steps} />);
    const [one, two] = screen.getAllByRole('listitem');
    const arrow = (item: HTMLElement | undefined) =>
      item?.querySelector<HTMLElement>('span[aria-hidden="true"]')?.className ?? '';

    expect(arrow(one)).toContain('after:right-[-1px]');
    expect(arrow(one)).not.toContain('border-dashed');
    expect(arrow(two)).toContain('after:left-[-1px]');
    expect(arrow(two)).toContain('border-dashed');
  });

  it('in forced-colors the arrowhead is clipped to a triangle: the system paints transparent borders, making a square', () => {
    render(<Sequence label="Flow" lanes={lanes} steps={steps} />);
    const [right, left] = screen
      .getAllByRole('listitem')
      .map((item) => item.querySelector<HTMLElement>('span[aria-hidden="true"]')?.className ?? '');
    const toRight = 'forced-colors:after:[clip-path:polygon(0_0,100%_50%,0_100%)]';
    const toLeft = 'forced-colors:after:[clip-path:polygon(100%_0,0_50%,100%_100%)]';

    expect(right?.split(' ')).toContain(toRight);
    expect(right?.split(' ')).not.toContain(toLeft);
    expect(left?.split(' ')).toContain(toLeft);
    expect(left?.split(' ')).not.toContain(toRight);
  });

  it('no SVG and no react-flow classes; no steps and no lanes do not crash', () => {
    const { container, rerender } = render(<Sequence label="Flow" lanes={lanes} steps={steps} />);

    expect(container.querySelector('svg')).toBeNull();
    expect(container.innerHTML).not.toContain('react-flow');
    rerender(<Sequence label="Flow" lanes={[]} steps={[]} />);
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });

  it('a step title is visible only in compact; an empty title is not set', () => {
    const titled: SequenceStep[] = [
      { ...steps[0]!, title: 'POST /x' },
      { ...steps[1]!, title: '' },
    ];
    const { container, rerender } = render(
      <Sequence mode="compact" label="Flow" lanes={lanes} steps={titled} />,
    );

    expect(screen.getByText('POST /x').getAttribute('title')).toBe('POST /x');
    expect(screen.getByText('200').hasAttribute('title')).toBe(false);
    rerender(<Sequence label="Flow" lanes={lanes} steps={titled} />);
    expect(container.querySelector('[title]')).toBeNull();
  });
});
