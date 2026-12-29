import type { MouseEvent } from 'react';

export interface EdgeLabelProps {
  edgeId: string;
  /** The name written on the line. */
  text: string;
  /** The middle of the name, in the coordinates of the sheet. */
  x: number;
  y: number;
  /** The colour of the frame. */
  color: string;
  /** Told the size of the box, in the units of the sheet, when it is drawn and when it changes. */
  onSize?: (width: number, height: number) => void;
  /**
   * Keep watching the size after it is told at the draw and at a change of the text (default). A name
   * nobody reads the size of is not watched: a watch on each of hundreds of names costs every frame.
   */
  watch?: boolean;
  /** A double click on the name: the edge takes a bend where it fell, as on the line. */
  onDoubleClick?: (event: MouseEvent) => void;
}
