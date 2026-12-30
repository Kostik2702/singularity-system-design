import { isOverlayOpen } from '@/canvas';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';
import type {
  FocusAfterDeletion,
  SchemaDeletion,
} from '@/common/types/features/editor/left-panel/schema-deletion';
import { focusRow, neighbours, screenOf } from '@/features/editor/left-panel/focus-row';

const NAME_FIELD_SELECTOR = '[data-testid="schema-name-editor"]';

export async function deleteSchema({ entry, rows, section, onDelete }: SchemaDeletion) {
  const ids = neighbours(rows, entry.id);
  // Before the write: after it the screen may be gone
  const isScreenAlive = section.current && screenOf(section.current);
  // A row or a type of the palette pressed while the deletion runs: the focus is theirs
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

  // A task later: deleting the open schema opens another one and draws the screen anew with the
  // list. The project button of the new header takes the focus first.
  if (ok) {
    setTimeout(() => focusAfterDeletion({ section, hasPressed, isScreenAlive, ids }), 0);
  }
}

function focusAfterDeletion({ section, hasPressed, isScreenAlive, ids }: FocusAfterDeletion) {
  // Not out of a window or a text field begun meanwhile
  if (isOverlayOpen() || hasFieldInUse()) {
    return;
  }

  // Nor from where the keys went meanwhile in this column
  if (hasPressed || section.current?.parentElement?.contains(document.activeElement)) {
    return;
  }

  if (isScreenAlive?.()) {
    focusRow(ids);
  }
}

function hasFieldInUse(): boolean {
  // A name field has no focus while its name is written, and takes it back after a refusal
  const hasNameField = document.querySelector(NAME_FIELD_SELECTOR) !== null;

  return hasNameField || document.activeElement?.matches('input, textarea') === true;
}
