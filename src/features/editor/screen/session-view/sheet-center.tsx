import type { DragEvent } from 'react';
import { acceptsNodeDrag, Canvas, NODE_TYPE_MIME } from '../../../../canvas';
import type { SheetCenterProps } from '../../../../common/types/features/editor/session-view';
import { TitleBlock } from '../../../sheet-stamp';

/** The sheet with its title block, and the drop of a type of the palette around it. */
export function SheetCenter(props: SheetCenterProps) {
  const { model, sheetRef, stampRef, isBusy } = props;
  const { onCommandRejected, initialViewport, facts } = props;
  const { schemaName, entryIndex } = facts;
  const { project } = model;
  const schemas = project.manifest.schemas;

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (!acceptsNodeDrag(event) || !model.takesLater?.()) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    const type = event.dataTransfer.getData(NODE_TYPE_MIME);
    const at = { x: event.clientX, y: event.clientY };

    if (type === '' || !model.addLater?.({ type, at })) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  }

  return (
    // around the sheet, not on it: an inert sheet gets no drop. "copy" here only while a type would be kept
    // for later; otherwise the sheet answers, or the guard of the window when it is closed (SSD-947)
    <div
      // the title block needs this much not to lie on the red bars (SSD-914)
      className="flex min-h-28 flex-1 flex-col"
      onDragOver={handleDragOver}
      onDropCapture={handleDrop}
    >
      <div ref={sheetRef} inert={isBusy} className="relative min-h-0 flex-1">
        <div className="absolute inset-0">
          <Canvas
            onCommandRejected={onCommandRejected}
            keepClearOf={stampRef}
            initialViewport={initialViewport}
          />
        </div>
        <TitleBlock
          ref={stampRef}
          projectName={project.manifest.name}
          schemaName={schemaName}
          index={entryIndex + 1}
          total={schemas.length}
          modified={schemas[entryIndex]?.updatedAt ?? project.manifest.updatedAt}
        />
      </div>
    </div>
  );
}
