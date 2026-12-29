import type { Viewport } from '../../canvas/canvas-api';

export interface SheetPaneSize {
  width: number;
  height: number;
}

export interface SheetFrame extends SheetPaneSize {
  viewport: Viewport;
}
