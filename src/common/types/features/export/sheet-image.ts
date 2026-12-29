import type { Viewport } from '@/common/types/canvas/canvas-api';
import type { SheetJob } from './export-files';

export interface SheetPaneSize {
  width: number;
  height: number;
}

export interface SheetFrame extends SheetPaneSize {
  viewport: Viewport;
}

export interface ExportSheetProps {
  job: SheetJob;
  /** A tight frame with its view; without it the pane is `paneSize` and the view is fitted to the nodes. */
  frame?: SheetFrame;
  onSettled: () => void;
}
