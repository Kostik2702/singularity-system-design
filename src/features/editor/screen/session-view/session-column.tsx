import type { SessionColumnProps } from '@/common/types/features/editor/session-view';
import { LeftColumn } from '@/features/editor/screen/left-column';

/** The left column of the session: it outlives a change of the schema. */
export function SessionColumn(props: SessionColumnProps) {
  const { model, session, addRef, onBlurCapture, onFocusCapture } = props;

  function addType(type: string) {
    if (!model.addLater?.({ type })) {
      addRef.current?.(type);
    }
  }

  return (
    <div className="contents" onBlurCapture={onBlurCapture} onFocusCapture={onFocusCapture}>
      <LeftColumn
        schemas={model.project.manifest.schemas}
        activeId={session?.schemaId ?? null}
        onSelect={model.select}
        onCreate={model.create}
        onRename={model.rename}
        onDelete={model.remove}
        holdFirst={session === null ? model.holdFirst : undefined}
        holdOpen={model.holdOpen}
        onAdd={session === null ? undefined : addType}
      />
    </div>
  );
}
