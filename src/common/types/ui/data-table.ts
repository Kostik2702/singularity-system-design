import type { ReactNode } from 'react';

export interface DataTableColumn {
  key: string;
  header: ReactNode;
  /** Hidden on screen, still read by assistive technology (the actions column). */
  isHeaderHidden?: boolean;
  /** A CSS width such as `120px`; without it the column shares the rest. */
  width?: string;
  isMonospace?: boolean;
  isMuted?: boolean;
}

export interface DataTableRow {
  key: string;
  /** Nesting level of the first column: 16px of indent per level. */
  depth?: number;
  /** Keyed by the column `key`. */
  cells: Record<string, ReactNode>;
}

export interface DataTableProps {
  /** Accessible name of the table and of its scroll area. */
  label: string;
  columns: DataTableColumn[];
  rows: DataTableRow[];
  className?: string;
}

export interface DataTableRowViewProps {
  row: DataTableRow;
  columns: DataTableColumn[];
}
