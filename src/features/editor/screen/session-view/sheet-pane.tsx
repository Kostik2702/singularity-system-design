import { CanvasProvider } from '../../../../canvas';
import { DOC_PART } from '../../../../common/constants/model/doc-part';
import type { SheetPaneProps } from '../../../../common/types/features/editor/session-view';
import { SchemaBranch } from './schema-branch';

/** The schema view: drawn while it is shown, and held hidden for one more task under the contracts view. */
export function SheetPane({ switchState, ...branch }: SheetPaneProps) {
  const isActive = switchState.view.kind === DOC_PART.schema;

  if (!isActive && !switchState.holdSheet) {
    return null;
  }

  return (
    <div hidden={!isActive} className={isActive ? 'contents' : undefined}>
      <CanvasProvider>
        <SchemaBranch
          {...branch}
          active={isActive}
          initialViewport={switchState.returnViewport ?? undefined}
          returns={switchState.returns}
        />
      </CanvasProvider>
    </div>
  );
}
