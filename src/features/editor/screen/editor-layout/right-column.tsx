import type { EditorRightColumnProps } from '../../../../common/types/features/editor/editor-layout';

export function RightColumn({ rightInert, children }: EditorRightColumnProps) {
  return (
    // a press on a control of this column works on the open schema (session/operations.ts)
    <div data-keeps-schema inert={rightInert} className="flex min-w-75 flex-1 overflow-y-auto">
      {children}
    </div>
  );
}
