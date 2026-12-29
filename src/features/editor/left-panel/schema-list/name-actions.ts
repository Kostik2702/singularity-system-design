import type { FocusEvent, KeyboardEvent, RefObject } from 'react';
import { isOverlayOpen } from '../../../../canvas';
import { KEYBOARD_KEY } from '../../../../common/constants/shared/keyboard-key';
import type { NameEditorContext } from '../../../../common/types/features/editor/name-editor';
import { isComposingKey } from '../../../../ui/components/input';
import { pointerPressed, whenReleased } from '../../screen/project-session';

export function handleNameKeyDown(
  editor: NameEditorContext,
  event: KeyboardEvent<HTMLInputElement>,
) {
  if (!isNameKey(event)) {
    return;
  }

  event.preventDefault();

  // Автоповтор зажатой клавиши (и той, что закончила составной ввод) - не новое нажатие.
  if (event.repeat) {
    return;
  }

  if (event.key === KEYBOARD_KEY.escape) {
    cancelName(editor);
  } else {
    confirmName(editor);
  }
}

export function handleNameBlur(editor: NameEditorContext, event: FocusEvent<HTMLInputElement>) {
  if (isWritingOrClosed(editor)) {
    return;
  }

  // a window that came over the field by itself or by a key confirms and cancels nothing; a press does
  if (isCoveredWithoutPress(editor.hasPressedPast)) {
    editor.setUnder([event.target.selectionStart, event.target.selectionEnd]);

    return;
  }

  leaveField(editor);
}

function isNameKey(event: KeyboardEvent<HTMLInputElement>): boolean {
  const isOwnKey = event.key === KEYBOARD_KEY.escape || event.key === KEYBOARD_KEY.enter;

  return isOwnKey && !isComposingKey(event);
}

function isWritingOrClosed(editor: NameEditorContext): boolean {
  return editor.isRunning.current || editor.isClosed.current;
}

function isCoveredWithoutPress(hasPressedPast: RefObject<boolean>): boolean {
  return isOverlayOpen() && !(hasPressedPast.current && pointerPressed());
}

function confirmName(editor: NameEditorContext) {
  const name = editor.value.trim();

  if (name === '') {
    editor.setInvalid(true);
  } else {
    void submitName(editor, name);
  }
}

function leaveField(editor: NameEditorContext) {
  const name = editor.value.trim();
  const hasName = name !== '';

  if (hasName && name !== editor.unchanged) {
    void submitName(editor, name);

    return;
  }

  if (hasName && !editor.isDuplicate) {
    cancelName(editor);

    return;
  }

  // the field and its words leave the column: not while the palette below is pressed (SSD-878)
  editor.onLeaving?.();
  whenReleased(() => cancelIfAway(editor));
}

function cancelIfAway(editor: NameEditorContext) {
  if (editor.isMounted.current && document.activeElement !== editor.ref.current) {
    cancelName(editor);
  }
}

function cancelName(editor: NameEditorContext) {
  if (editor.isClosed.current) {
    return;
  }

  editor.isClosed.current = true;
  editor.onCancel();
}

async function submitName(editor: NameEditorContext, name: string) {
  if (isWritingOrClosed(editor)) {
    return;
  }

  editor.isRunning.current = true;
  // A disabled field that still holds the focus is blurred later, by whatever takes the focus (a dialog
  // opened by the write), in the middle of a React commit; blur it here, in the handler, where it is safe.
  editor.ref.current?.blur();
  editor.setSentNames(editor.otherNames);
  const ok = await editor.onSubmit(name).catch(() => false);

  if (ok) {
    editor.isClosed.current = true;

    return;
  }

  editor.isRunning.current = false;
  editor.setSentNames(null);
}
