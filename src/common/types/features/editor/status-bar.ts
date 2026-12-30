import type { ReactNode } from 'react';
import type { PersistenceStatus } from '@/common/types/editor/persistence-status';

export interface SheetBar {
  nodeCount: number;
  edgeCount: number;
  zoomPercent: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
}

export interface ContractsBar {
  /** Stands in place of the sheet counts; null while there is nothing to count. */
  summary: string | null;
  escapeHint: string;
}

export interface StatusBarBase {
  saveState: PersistenceStatus;
  isAutosaveOn: boolean;
  onToggleAutosave(): void;
  /** A region of its own for the screen reader, so the save state is not read again. */
  announcement?: ReactNode;
}

export type StatusBarProps = StatusBarBase & StatusBarContent;

export type StatusBarContent = SheetStatusBar | ContractsStatusBar;

export type SheetStatusBar = SheetBar & ContractsBarAbsent;

export type ContractsStatusBar = ContractsBar & SheetBarAbsent;

export type ContractsBarAbsent = { [Key in keyof ContractsBar]?: undefined };

export type SheetBarAbsent = { [Key in keyof SheetBar]?: undefined };
