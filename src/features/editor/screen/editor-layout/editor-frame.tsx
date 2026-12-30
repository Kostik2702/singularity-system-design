import { useMemo, useState } from 'react';
import type { EditorFrameProps } from '@/common/types/features/editor/screen/editor-layout';
import { FrameSlotsContext } from './frame-slots-context';

/**
 * The inner `EditorLayout` is built anew while `left` stays. It puts its top and bottom into the
 * slots here, so the order in the document is the same as without the frame.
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
      {/*
        A change of the schema waits for a button pressed here (`open` in `session/open-session`)
      */}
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
