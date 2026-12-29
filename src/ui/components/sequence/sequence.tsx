import type { CSSProperties, ReactNode } from 'react';
import { cx } from '../styles';

export type SequenceLane = {
  key: string;
  /** Шапка дорожки (значок, имя, роль); в режиме compact не показывается. */
  head: ReactNode;
};

export type SequenceStep = {
  key: string;
  /** Индексы дорожек: стрелка идёт от `from` к `to`; равные индексы не допускаются. */
  from: number;
  to: number;
  label: ReactNode;
  /** Всплывающая подсказка подписи (обычным текстом); только в compact, где подпись обрезается. */
  title?: string;
  /** Подпись под стрелкой (full); в compact не показывается. */
  caption?: ReactNode;
  dashed?: boolean;
  /** Текст для чтения с экрана перед подписью, например «A → B:». */
  srLabel?: string;
};

export type SequenceProps = {
  lanes: SequenceLane[];
  steps: SequenceStep[];
  /** full - деталь: шапка, линии жизни, подпись под стрелкой; compact - строка списка. */
  mode?: 'full' | 'compact';
  /** Доступное имя списка шагов. */
  label: string;
  className?: string;
};

/** Лишний столбец-промежуток между дорожками: ширина дорожки --lw, между ними резиновые столбцы. */
function columns(count: number): string {
  return `var(--lw) repeat(${Math.max(count - 1, 0)}, minmax(0, 1fr) var(--lw))`;
}

const lineBase =
  "relative h-0 self-stretch border-t-[1.5px] border-edge after:absolute after:top-[-6px] after:content-[''] after:border-y-[5px] after:border-y-transparent";
// forced-colors paints the transparent borders too, so the arrowhead is clipped back to a triangle
const lineRight =
  'after:right-[-1px] after:border-l-[8px] after:border-l-edge forced-colors:after:[clip-path:polygon(0_0,100%_50%,0_100%)]';
const lineLeft =
  'after:left-[-1px] after:border-r-[8px] after:border-r-edge forced-colors:after:[clip-path:polygon(100%_0,0_50%,100%_100%)]';

/**
 * Схема взаимодействия на CSS-сетке (без SVG и React Flow): дорожки и стрелки-шаги с подписью.
 * Стороны и шаги приходят снаружи, домена здесь нет. Слияние и «+N» - забота вызывающего.
 */
export function Sequence({ lanes, steps, mode = 'full', label, className }: SequenceProps) {
  const full = mode === 'full';
  const style = {
    '--cols': columns(lanes.length),
    '--lw': full ? '160px' : '0px',
  } as CSSProperties;
  const grid = 'grid [grid-template-columns:var(--cols)]';

  return (
    <div data-mode={mode} style={style} className={cx('relative', className)}>
      {full ? (
        <div aria-hidden="true" className={cx(grid, 'pointer-events-none absolute inset-0')}>
          {lanes.map((lane, index) => (
            <i
              key={lane.key}
              style={{ gridColumn: 2 * index + 1 }}
              className="row-start-1 w-0 justify-self-center border-l border-dashed border-border"
            />
          ))}
        </div>
      ) : null}
      {full ? (
        <div className={cx(grid, 'relative mb-1.5')}>
          {lanes.map((lane, index) => (
            <div
              key={lane.key}
              style={{ gridColumn: 2 * index + 1 }}
              className="flex flex-col items-center gap-1 bg-panel pb-1 text-center"
            >
              {lane.head}
            </div>
          ))}
        </div>
      ) : null}
      <ol
        aria-label={label}
        className={cx(grid, 'relative m-0 list-none p-0', full ? 'gap-y-2.5' : 'gap-y-0.5')}
      >
        {steps.map((step, row) => {
          const lo = Math.min(step.from, step.to);
          const hi = Math.max(step.from, step.to);
          const rtl = step.from > step.to;

          return (
            <li
              key={step.key}
              data-step={step.key}
              style={{ gridColumn: `${2 * lo + 1} / ${2 * hi + 2}`, gridRow: row + 1 }}
              className={cx(
                'flex flex-col items-center px-[calc(var(--lw)/2)]',
                full ? 'gap-0.75' : 'gap-0',
              )}
            >
              {step.srLabel ? <span className="sr-only">{step.srLabel} </span> : null}
              <span
                title={full ? undefined : step.title || undefined}
                className={
                  full
                    ? 'flex max-w-full flex-wrap items-center justify-center gap-1.5 bg-panel px-1.5 text-center font-mono text-mono leading-4.5'
                    : 'block max-w-full self-center truncate font-mono text-mono leading-4.5 whitespace-nowrap'
                }
              >
                {step.label}
              </span>
              <span
                aria-hidden="true"
                className={cx(lineBase, rtl ? lineLeft : lineRight, step.dashed && 'border-dashed')}
              />
              {full && step.caption ? (
                <span className="text-center text-caption text-faint">{step.caption}</span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
