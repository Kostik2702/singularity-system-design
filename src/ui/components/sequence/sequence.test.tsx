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
  it('full: шапки дорожек, линии жизни, подпись под стрелкой', () => {
    const { container } = render(<Sequence label="Flow" lanes={lanes} steps={steps} />);

    expect(screen.getByText('Client')).toBeTruthy();
    expect(screen.getByText('DB')).toBeTruthy();
    expect(container.querySelectorAll('i')).toHaveLength(3);
    expect(screen.getByText('body')).toBeTruthy();
    expect(container.firstElementChild?.getAttribute('data-mode')).toBe('full');
  });

  it('compact: без шапок, линий жизни и подписи под стрелкой, ширина дорожки 0', () => {
    const { container } = render(
      <Sequence mode="compact" label="Flow" lanes={lanes} steps={steps} />,
    );

    expect(screen.queryByText('Client')).toBeNull();
    expect(container.querySelectorAll('i')).toHaveLength(0);
    expect(screen.queryByText('body')).toBeNull();
    expect((container.firstElementChild as HTMLElement).style.getPropertyValue('--lw')).toBe('0px');
    expect(screen.getByText('POST /x').className).toContain('truncate');
  });

  it('шаги - список с доступным именем, текст для чтения с экрана перед подписью', () => {
    render(<Sequence label="Flow" lanes={lanes} steps={steps} />);
    const list = screen.getByRole('list', { name: 'Flow' });
    const items = within(list).getAllByRole('listitem');

    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain('Client → Server:');
    expect(items[0]?.textContent).toContain('POST /x');
  });

  it('шаг занимает столбцы от меньшей дорожки до большей независимо от направления', () => {
    render(<Sequence label="Flow" lanes={lanes} steps={steps} />);
    const [one, two] = screen.getAllByRole('listitem');

    expect((one as HTMLElement).style.gridColumn).toBe('1 / 4');
    expect((two as HTMLElement).style.gridColumn).toBe('1 / 6');
    expect((two as HTMLElement).style.gridRow).toBe('2');
  });

  it('направление справа налево рисует наконечник слева, пунктир только у dashed', () => {
    render(<Sequence label="Flow" lanes={lanes} steps={steps} />);
    const [one, two] = screen.getAllByRole('listitem');
    const arrow = (item: HTMLElement | undefined) =>
      item?.querySelector<HTMLElement>('span[aria-hidden="true"]')?.className ?? '';

    expect(arrow(one)).toContain('after:right-[-1px]');
    expect(arrow(one)).not.toContain('border-dashed');
    expect(arrow(two)).toContain('after:left-[-1px]');
    expect(arrow(two)).toContain('border-dashed');
  });

  it('в forced-colors наконечник обрезан в треугольник к получателю: система красит прозрачные рамки, выходит квадрат (SSD-932)', () => {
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

  it('без SVG и без классов react-flow; нет шагов и нет дорожек не падают', () => {
    const { container, rerender } = render(<Sequence label="Flow" lanes={lanes} steps={steps} />);

    expect(container.querySelector('svg')).toBeNull();
    expect(container.innerHTML).not.toContain('react-flow');
    rerender(<Sequence label="Flow" lanes={[]} steps={[]} />);
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });

  it('title шага виден только в compact; пустой title не ставится', () => {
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
