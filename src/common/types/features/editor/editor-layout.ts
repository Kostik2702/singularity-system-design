import type { ReactNode } from 'react';

export interface EditorLayoutProps {
  top?: ReactNode;
  left?: ReactNode;
  /** The bars above the centre: a notice, a save error. */
  alerts?: ReactNode;
  center: ReactNode;
  right?: ReactNode;
  /** The right column does not take pointer or keys while a switch of the sheet is under way. */
  rightInert?: boolean;
  /** The status bar and whatever hangs on the screen as a whole (dialogs). */
  bottom?: ReactNode;
}

export interface EditorFrameProps extends Pick<EditorLayoutProps, 'left'> {
  children: ReactNode;
}

export interface EditorRightColumnProps extends Pick<EditorLayoutProps, 'rightInert'> {
  children: ReactNode;
}
