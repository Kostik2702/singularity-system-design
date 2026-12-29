// The app window hands drag and drop to the page (`dragDropEnabled: false`), and a page opens what is dropped on it:
// a file or a link takes the place of the app, and unsaved work is gone (SSD-845). So every drop is cancelled but
// two: text into a field that takes typing, and a palette node on the sheet.
import { TEXT_FIELD_STATE } from '../common/constants/app/text-field-state';
import { DOM_EVENT } from '../common/constants/shared/dom-event';
import { textFieldAt } from './system-menu';

/** Plain text going into an editable field. Only the types of a drag can be read while it is carried. */
function isTextForField(target: EventTarget | null, types: readonly string[]): boolean {
  // Files and links carry plain text along with them: they have no place anywhere, a field included.
  if (!types.includes('text/plain') || types.includes('Files') || types.includes('text/uri-list')) {
    return false;
  }

  return textFieldAt(target) === TEXT_FIELD_STATE.editable;
}

function blockForeignDrop(event: DragEvent): void {
  const data = event.dataTransfer;

  if (isTextForField(event.target, data?.types ?? [])) {
    return;
  }

  // Both events: the app on a Mac gets `drop` even after `dragover` has said no.
  event.preventDefault();

  // A cancelled `dragover` says "drop here", the effect `none` says "not here". The sheet takes a palette node by
  // setting its own effect: its handler runs after this one.
  if (data && event.type === DOM_EVENT.dragover) {
    data.dropEffect = 'none';
  }
}

/**
 * Listeners for the whole life of the page, in the capture phase of `window`: no screen, dialog or handler that
 * stops the event can get around them. A second call adds nothing.
 */
export function installForeignDropGuard(): void {
  window.addEventListener(DOM_EVENT.dragover, blockForeignDrop, true);
  window.addEventListener(DOM_EVENT.drop, blockForeignDrop, true);
}
