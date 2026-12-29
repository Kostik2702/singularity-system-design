import { isOverlayOpen } from '../../../../canvas';
import { DOM_EVENT } from '../../../../common/constants/shared/dom-event';
import type {
  FocusAfterDeletion,
  SchemaDeletion,
} from '../../../../common/types/features/editor/schema-deletion';
import { focusRow, neighbours, screenOf } from '../focus-row';

export async function deleteSchema({ entry, rows, section, onDelete }: SchemaDeletion) {
  const ids = neighbours(rows, entry.id);
  // до записи: после неё экрана может уже не быть
  const isScreenAlive = section.current && screenOf(section.current);
  // a row or a type of the palette pressed while the deletion runs: the focus is theirs (SSD-949, FR-7)
  let hasPressed = false;

  function notePress() {
    hasPressed = true;
  }

  document.addEventListener(DOM_EVENT.pointerdown, notePress, true);
  const ok = await Promise.resolve(onDelete(entry.id)).then(
    (isDeleted) => isDeleted !== false,
    () => false,
  );

  document.removeEventListener(DOM_EVENT.pointerdown, notePress, true);

  // после такта: удаление открытой схемы открывает другую, и экран рисуется заново вместе со списком
  // (кнопка проекта новой шапки берёт фокус первой, это — после неё)
  if (ok) {
    setTimeout(() => focusAfterDeletion({ section, hasPressed, isScreenAlive, ids }), 0);
  }
}

function focusAfterDeletion({ section, hasPressed, isScreenAlive, ids }: FocusAfterDeletion) {
  // not out of a name field or a window begun meanwhile (SSD-905)
  if (isOverlayOpen() || document.activeElement?.matches('input, textarea')) {
    return;
  }

  // nor from where the keys went meanwhile in this column (SSD-949)
  if (hasPressed || section.current?.parentElement?.contains(document.activeElement)) {
    return;
  }

  if (isScreenAlive?.()) {
    focusRow(ids);
  }
}
