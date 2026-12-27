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

/** The frame of the editor screen, the same with a sheet open and without one. */
export function EditorLayout({
  top,
  left,
  alerts,
  center,
  right,
  rightInert,
  bottom,
}: EditorLayoutProps) {
  return (
    <div className="flex h-screen flex-col bg-canvas text-body text-text">
      {top}
      <div className="flex min-h-0 flex-1">
        {left}
        <main className="flex min-w-0 shrink basis-140 grow-999 flex-col">
          {alerts}
          {center}
        </main>
        {right === undefined ? null : (
          // a press on a control of this column works on the open schema (project-session.ts)
          <div
            data-keeps-schema
            inert={rightInert}
            className="flex min-w-75 flex-1 overflow-y-auto"
          >
            {right}
          </div>
        )}
      </div>
      {bottom}
    </div>
  );
}
