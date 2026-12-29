import type { ReactNode } from 'react';
import type { PersistenceStatus } from '@/common/types/editor/persistence-status';

/** The sheet: the counts of the diagram and its zoom. */
export interface SheetBar {
  nodeCount: number;
  edgeCount: number;
  zoomPercent: number;
  /** False at the end of the zoom range: the button of that direction is off. */
  canZoomIn: boolean;
  canZoomOut: boolean;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
}

/** The contracts view: no zoom, the number of contracts of the selection and the way back (ux.md 1.1). */
export interface ContractsBar {
  /** What stands where the counts of the sheet stand; `null` while there is nothing to count. */
  summary: string | null;
  escHint: string;
}

export interface StatusBarBase {
  saveState: PersistenceStatus;
  autosave: boolean;
  onToggleAutosave(): void;
  /** Announcements for the screen reader, a region of their own so that the save state is not read again (FR-122). */
  announcement?: ReactNode;
}

export type StatusBarProps = StatusBarBase & StatusBarContent;

/** What differs between the sheet and the contracts view: the bar of one of them. */
export type StatusBarContent = SheetStatusBar | ContractsStatusBar;

export type SheetStatusBar = SheetBar & ContractsBarAbsent;

export type ContractsStatusBar = ContractsBar & SheetBarAbsent;

export type ContractsBarAbsent = { [K in keyof ContractsBar]?: undefined };

export type SheetBarAbsent = { [K in keyof SheetBar]?: undefined };
