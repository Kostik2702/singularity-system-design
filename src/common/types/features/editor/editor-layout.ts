import type { ReactNode } from 'react';

export interface EditorLayoutProps {
  top?: ReactNode;
  left?: ReactNode;
  /** The bars above the centre: a notice, a save error. */
  alerts?: ReactNode;
  center: ReactNode;
  right?: ReactNode;
  /** The right column ignores pointer and keys while the sheet is being switched. */
  isRightInert?: boolean;
  /** The status bar and what hangs on the whole screen, such as dialogs. */
  bottom?: ReactNode;
}

export interface EditorFrameProps extends Pick<EditorLayoutProps, 'left'> {
  children: ReactNode;
}

export interface EditorRightColumnProps extends Pick<EditorLayoutProps, 'isRightInert'> {
  children: ReactNode;
}
