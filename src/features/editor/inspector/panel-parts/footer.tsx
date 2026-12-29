import type { PanelFooterProps } from '../../../../common/types/features/editor/panel-parts';
import { Button } from '../../../../ui/components/button';

export function Footer({ id, deleteLabel, onDelete }: PanelFooterProps) {
  return (
    <>
      <div className="flex-1" />
      <div
        data-entity-id={id}
        className="flex items-center justify-end border-t border-border pt-3"
      >
        <Button variant="danger" data-testid="inspector-delete" onClick={onDelete}>
          {deleteLabel}
        </Button>
      </div>
    </>
  );
}
