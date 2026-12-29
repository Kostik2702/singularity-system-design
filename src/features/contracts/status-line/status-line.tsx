import type { StatusLineProps } from '../../../common/types/features/contracts/status-line';
import { ActionButton } from './action-button';

/** Объявление в строке состояния; `quiet` - только диктору (SSD-808, G-6). */
export function StatusLine({ announcement, onRun, onFocusLost }: StatusLineProps) {
  return (
    <span
      data-testid="contracts-announcement"
      // в объявлении имя контракта: длинное без пробелов переносится, а не растягивает вид
      className={announcement.quiet ? 'sr-only' : 'min-w-0 wrap-anywhere'}
    >
      {announcement.text}
      {announcement.action === undefined ? null : (
        <ActionButton action={announcement.action} onRun={onRun} onFocusLost={onFocusLost} />
      )}
    </span>
  );
}
