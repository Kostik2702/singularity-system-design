import type { Ref } from 'react';

export interface TitleBlockProps {
  projectName: string;
  schemaName: string;
  /** Counted from 1. */
  index: number;
  total: number;
  /** ISO timestamp. */
  modified: string;
  /** Lets the caller keep a node from going under the block. */
  ref?: Ref<HTMLDListElement>;
}

export interface StampCellProps {
  label: string;
  value: string;
  testId: string;
  className: string;
}
