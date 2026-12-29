import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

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

const Frame = createContext<HTMLElement | null>(null);

/**
 * The frame that outlives the open schema: `left` stands in it while the `EditorLayout` inside is built anew (SSD-924).
 * That one puts its top and bottom into the slots here, so the order in the document is the same as without the frame.
 */
export function EditorFrame({ left, children }: { left?: ReactNode; children: ReactNode }) {
  const [frame, setFrame] = useState<HTMLElement | null>(null);

  return (
    <div ref={setFrame} className="flex h-screen flex-col bg-canvas text-body text-text">
      {/* a change of the schema waits for a button pressed here (project-session.ts) */}
      <div data-top-bar className="contents" />
      <div className="flex min-h-0 flex-1">
        {left}
        {frame === null ? null : <Frame.Provider value={frame}>{children}</Frame.Provider>}
      </div>
      <div className="contents" />
    </div>
  );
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
  const frame = useContext(Frame);
  const middle = (
    <>
      <main className="flex min-w-0 shrink basis-140 grow-999 flex-col">
        {alerts}
        {center}
      </main>
      {right === undefined ? null : (
        // a press on a control of this column works on the open schema (project-session.ts)
        <div data-keeps-schema inert={rightInert} className="flex min-w-75 flex-1 overflow-y-auto">
          {right}
        </div>
      )}
    </>
  );

  // inside `EditorFrame`: its left column is there already
  if (frame !== null) {
    return (
      <>
        {createPortal(top, frame.firstElementChild!)}
        {middle}
        {createPortal(bottom, frame.lastElementChild!)}
      </>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-canvas text-body text-text">
      {top}
      <div className="flex min-h-0 flex-1">
        {left}
        {middle}
      </div>
      {bottom}
    </div>
  );
}
