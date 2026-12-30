import { CanvasProvider } from '@/canvas';
import { DOC_PART } from '@/common/constants/model/doc-part';
import type { SheetPaneProps } from '@/common/types/features/editor/screen/session-view';
import { SchemaBranch } from '@/features/editor/screen/session-view/sheet/schema-branch';

/** The sheet is held hidden for one more task under the contracts view. */
export function SheetPane({ switchState, ...branch }: SheetPaneProps) {
  const isActive = switchState.view.kind === DOC_PART.schema;

  if (!isActive && !switchState.shouldHoldSheet) {
    return null;
  }

  return (
    <div hidden={!isActive} className={isActive ? 'contents' : undefined}>
      <CanvasProvider>
        <SchemaBranch
          {...branch}
          isActive={isActive}
          initialViewport={switchState.returnViewport ?? undefined}
          returns={switchState.returns}
        />
      </CanvasProvider>
    </div>
  );
}
