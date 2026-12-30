import type { RefObject } from 'react';
import type { ModelError } from '@/model/ops';
import type { Viewport } from './canvas-api';

export interface CanvasProps {
  /**
   * An editor command the canvas sent was rejected. The canvas already shows the editor state again;
   * this is the hook to tell the user. Defaults to `console.error`.
   */
  onCommandRejected?: (error: ModelError) => void;
  /**
   * Whether the connection points can show. False is for a picture of the sheet: they are out of
   * sight even under the pointer. Defaults to true.
   */
  shouldShowHandles?: boolean;
  /**
   * Called once, when the nodes are in place and the fit of the view to them has stopped moving: the
   * sheet is ready to be drawn into a picture. Not called when the sheet never gets there.
   */
  onSettled?: () => void;
  /**
   * An element that lies over the sheet (the stamp). A node dropped from the palette is put where
   * it is neither under that element nor partly outside the sheet.
   */
  keepClearOf?: RefObject<Element | null>;
  /** The view the sheet opens with; with it the view is not fitted to the nodes. */
  initialViewport?: Viewport;
}

export interface SettledSignalProps {
  isEmpty: boolean;
  onSettled: () => void;
}
