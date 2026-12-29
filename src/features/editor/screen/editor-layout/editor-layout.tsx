import { useContext } from 'react';
import { createPortal } from 'react-dom';
import type { EditorLayoutProps } from '../../../../common/types/features/editor/editor-layout';
import { FrameSlotsContext } from './frame-slots-context';
import { RightColumn } from './right-column';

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
  const slots = useContext(FrameSlotsContext);
  const middle = (
    <>
      <main className="flex min-w-0 shrink basis-140 grow-999 flex-col">
        {alerts}
        {center}
      </main>
      {/* absent, not empty: its effects are then cleaned up before those of the centre */}
      {right === undefined ? null : <RightColumn rightInert={rightInert}>{right}</RightColumn>}
    </>
  );

  // inside `EditorFrame`: its left column is there already
  if (slots !== null) {
    return (
      <>
        {createPortal(top, slots.top)}
        {middle}
        {createPortal(bottom, slots.bottom)}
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
