import type { CSSProperties } from 'react';
import type { SequenceLane, SequenceProps } from '@/common/types/ui/components/sequence';
import { joinClassNames } from '@/ui/components/styles';

const GRID_CLASS = 'grid [grid-template-columns:var(--cols)]';

/** A lane is `--lw` wide, and stretching columns stand between the lanes. */
function columns(count: number): string {
  return `var(--lw) repeat(${Math.max(count - 1, 0)}, minmax(0, 1fr) var(--lw))`;
}

const lineBase =
  "relative h-0 self-stretch border-t-[1.5px] border-edge after:absolute after:top-[-6px] after:content-[''] after:border-y-[5px] after:border-y-transparent";
// `forced-colors` paints the transparent borders too, so the arrowhead is clipped back to a triangle
const lineRight =
  'after:right-[-1px] after:border-l-[8px] after:border-l-edge forced-colors:after:[clip-path:polygon(0_0,100%_50%,0_100%)]';
const lineLeft =
  'after:left-[-1px] after:border-r-[8px] after:border-r-edge forced-colors:after:[clip-path:polygon(100%_0,0_50%,100%_100%)]';

// Not a component: the scheme is drawn on each key press of the editor, and its renders are counted
function fullLanes(lanes: SequenceLane[]) {
  return (
    <>
      <div
        aria-hidden="true"
        className={joinClassNames(GRID_CLASS, 'pointer-events-none absolute inset-0')}
      >
        {lanes.map((lane, index) => (
          <i
            key={lane.key}
            style={{ gridColumn: 2 * index + 1 }}
            className="row-start-1 w-0 justify-self-center border-l border-dashed border-border"
          />
        ))}
      </div>
      <div className={joinClassNames(GRID_CLASS, 'relative mb-1.5')}>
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
    </>
  );
}

/**
 * A CSS grid, no SVG and no React Flow. It knows no domain: merging and "+N" are the caller's job.
 */
export function Sequence({ lanes, steps, mode = 'full', label, className }: SequenceProps) {
  const isFull = mode === 'full';
  const style = {
    '--cols': columns(lanes.length),
    '--lw': isFull ? '160px' : '0px',
  } as CSSProperties;

  return (
    <div data-mode={mode} style={style} className={joinClassNames('relative', className)}>
      {isFull ? fullLanes(lanes) : null}
      <ol
        aria-label={label}
        className={joinClassNames(
          GRID_CLASS,
          'relative m-0 list-none p-0',
          isFull ? 'gap-y-2.5' : 'gap-y-0.5',
        )}
      >
        {steps.map((step, row) => {
          const low = Math.min(step.from, step.to);
          const high = Math.max(step.from, step.to);
          const isRightToLeft = step.from > step.to;

          return (
            <li
              key={step.key}
              data-step={step.key}
              style={{ gridColumn: `${2 * low + 1} / ${2 * high + 2}`, gridRow: row + 1 }}
              className={joinClassNames(
                'flex flex-col items-center px-[calc(var(--lw)/2)]',
                isFull ? 'gap-0.75' : 'gap-0',
              )}
            >
              {step.screenReaderLabel ? (
                <span className="sr-only">{step.screenReaderLabel} </span>
              ) : null}
              <span
                title={isFull ? undefined : step.title || undefined}
                className={
                  isFull
                    ? 'flex max-w-full flex-wrap items-center justify-center gap-1.5 bg-panel px-1.5 text-center font-mono text-mono leading-4.5'
                    : 'block max-w-full self-center truncate font-mono text-mono leading-4.5 whitespace-nowrap'
                }
              >
                {step.label}
              </span>
              <span
                aria-hidden="true"
                className={joinClassNames(
                  lineBase,
                  isRightToLeft ? lineLeft : lineRight,
                  step.isDashed && 'border-dashed',
                )}
              />
              {isFull && step.caption ? (
                <span className="text-center text-caption text-faint">{step.caption}</span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
