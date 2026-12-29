import type { Ref } from 'react';

export interface TitleBlockProps {
  projectName: string;
  schemaName: string;
  /** Position of the schema in the project, counted from 1. */
  index: number;
  total: number;
  /** ISO timestamp. */
  modified: string;
  /** The element itself, for whoever has to keep a node from under it. */
  ref?: Ref<HTMLDListElement>;
}

export interface StampCellProps {
  label: string;
  value: string;
  testId: string;
  className: string;
}
