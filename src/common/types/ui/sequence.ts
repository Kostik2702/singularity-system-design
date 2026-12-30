import type { ReactNode } from 'react';

export interface SequenceLane {
  key: string;
  /** Not shown in `compact` mode. */
  head: ReactNode;
}

export interface SequenceStep {
  key: string;
  /** Lane indexes; `from` and `to` must differ. */
  from: number;
  to: number;
  label: ReactNode;
  /** Plain-text tooltip of the label; only `compact` mode, which truncates the label. */
  title?: string;
  /** Under the arrow; `full` mode only. */
  caption?: ReactNode;
  isDashed?: boolean;
  /** Read by screen readers before the label, e.g. `A → B:`. */
  screenReaderLabel?: string;
}

export interface SequenceProps {
  lanes: SequenceLane[];
  steps: SequenceStep[];
  /** `full` (detail view) draws heads, lifelines and captions; `compact` is a list row. */
  mode?: 'full' | 'compact';
  /** Accessible name of the list of steps. */
  label: string;
  className?: string;
}
