import { useMemo, useState } from 'react';
import type { EditorFrameProps } from '../../../../common/types/features/editor/editor-layout';
import { FrameSlotsContext } from './frame-slots-context';

/**
 * The frame that outlives the open schema: `left` stands in it while the `EditorLayout` inside is built anew.
 * That one puts its top and bottom into the slots here, so the order in the document is the same as without the frame.
 */
export function EditorFrame({ left, children }: EditorFrameProps) {
  const [top, setTop] = useState<HTMLElement | null>(null);
  const [bottom, setBottom] = useState<HTMLElement | null>(null);
  const slots = useMemo(
    () => (top === null || bottom === null ? null : { top, bottom }),
    [top, bottom],
  );

  return (
    <div className="flex h-screen flex-col bg-canvas text-body text-text">
      {/* a change of the schema waits for a button pressed here (session/open-session.ts) */}
      <div ref={setTop} data-top-bar className="contents" />
      <div className="flex min-h-0 flex-1">
        {left}
        {slots === null ? null : (
          <FrameSlotsContext.Provider value={slots}>{children}</FrameSlotsContext.Provider>
        )}
      </div>
      <div ref={setBottom} className="contents" />
    </div>
  );
}
