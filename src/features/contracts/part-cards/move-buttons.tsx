import type { MoveButtonsProps } from '../../../common/types/features/contracts/edit-fields';
import { IconButton } from '../../../ui/components/icon-button';

/**
 * Кнопки порядка части: вверх, вниз (FR-40, Should). На краю не `disabled`, а `aria-disabled`: часть, дошедшая до
 * края, оставляет фокус на своей кнопке (SSD-808, G-5).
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
