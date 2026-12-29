import type { RowActionButtonsProps } from '@/common/types/features/contracts/contract-row';
import { IconButton } from '@/ui/components/icon-button';

const ACTION_BUTTON_SIZE_PX = 24;

export function RowActionButtons({ actions, titleId, t }: RowActionButtonsProps) {
  return (
    <div
      data-testid="row-actions"
      className="absolute top-1 right-1 flex items-center gap-0.5 rounded-md bg-panel opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
    >
      <IconButton
        icon="chevron-down"
        size={ACTION_BUTTON_SIZE_PX}
        className="rotate-180"
        aria-label={t('moveUp')}
        aria-describedby={titleId}
        // Not `disabled`: the button of a row that reached the end keeps the focus.
        aria-disabled={actions.onUp === undefined || undefined}
        onClick={actions.onUp}
      />
      <IconButton
        icon="chevron-down"
        size={ACTION_BUTTON_SIZE_PX}
        aria-label={t('moveDown')}
        aria-describedby={titleId}
        aria-disabled={actions.onDown === undefined || undefined}
        onClick={actions.onDown}
      />
      {actions.onDuplicate !== undefined && (
        <IconButton
          icon="copy"
          size={ACTION_BUTTON_SIZE_PX}
          aria-label={t('duplicate')}
          aria-describedby={titleId}
          onClick={actions.onDuplicate}
        />
      )}
      {actions.onDelete !== undefined && (
        <IconButton
          icon="trash"
          size={ACTION_BUTTON_SIZE_PX}
          aria-label={t('delete')}
          aria-describedby={titleId}
          onClick={actions.onDelete}
        />
      )}
    </div>
  );
}
