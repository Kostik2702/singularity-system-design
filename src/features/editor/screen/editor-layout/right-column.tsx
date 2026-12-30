import type { EditorRightColumnProps } from '@/common/types/features/editor/screen/editor-layout';

export function RightColumn({ isRightInert, children }: EditorRightColumnProps) {
  return (
    // A press on a control of this column works on the open schema (`session/operations.ts`)
    <div data-keeps-schema inert={isRightInert} className="flex min-w-75 flex-1 overflow-y-auto">
      {children}
    </div>
  );
}
