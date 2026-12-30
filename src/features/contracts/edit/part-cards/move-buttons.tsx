import type { MoveButtonsProps } from '@/common/types/features/contracts/edit/edit-fields';
import { IconButton } from '@/ui/components/icon-button';

/**
 * At an end a button gets `aria-disabled`, not `disabled`:
 * a part moved to the edge keeps focus on its button.
 */
export function MoveButtons({ index, total, t, onMove }: MoveButtonsProps) {
  function handleUpClick() {
    if (index > 0) {
      onMove(index - 1);
    }
  }

  function handleDownClick() {
    if (index < total - 1) {
      onMove(index + 1);
    }
  }

  return (
    <>
      <IconButton
        icon="chevron-down"
        size={24}
        aria-label={t('moveUp')}
        className="rotate-180"
        aria-disabled={index <= 0 || undefined}
        onClick={handleUpClick}
      />
      <IconButton
        icon="chevron-down"
        size={24}
        aria-label={t('moveDown')}
        aria-disabled={index >= total - 1 || undefined}
        onClick={handleDownClick}
      />
    </>
  );
}
