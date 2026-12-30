import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { DraftFlushReason } from '@/common/types/features/contracts/edit/draft-flush';
import type {
  CommitFieldContext,
  CommitRefocus,
  PendingCommit,
} from '@/common/types/features/contracts/edit/queue-fields';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import { COMMIT_REFOCUS } from '@/common/constants/features/contracts/commit-refocus';
import { DRAFT_FLUSH_REQUEST } from '@/common/constants/features/contracts/draft-flush-request';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';
import { isComposingKey } from '@/ui/components/input';
import { hasHeldDrafts, registerDraftFlusher } from '@/features/contracts/edit/draft-flush';
import { useEdit } from '@/features/contracts/edit/edit-context';
import { getAt, textOf } from '@/features/contracts/edit/edit-support';

export function useCommitField(path: ContractPath) {
  const context = useEdit();
  const current = textOf(getAt(context.raw, path));
  const [draft, setDraft] = useState(current);
  const [seen, setSeen] = useState(current);
  const [isAsking, setAsking] = useState(false);

  if (current !== seen) {
    // The model value changed elsewhere (undo, group edit): the draft follows, the question closes.
    setSeen(current);
    setDraft(current);
    setAsking(false);
  }

  const groupSize = context.queue?.groupSize ?? 1;
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const renameRef = useRef<HTMLButtonElement>(null);
  const isByKeyboardRef = useRef(false);
  // React reports no blur when a focused question button unmounts, so this stays `true`.
  const isInQuestionRef = useRef(false);
  // After an answer focus returns to the field: Revert selects the value, Rename puts the caret last.
  const refocusRef = useRef<CommitRefocus | null>(null);
  const field: CommitFieldContext = {
    context,
    path,
    current,
    draft,
    isAsking,
    groupSize,
    setDraft,
    setAsking,
    inputRef,
    isByKeyboardRef,
    isInQuestionRef,
    refocusRef,
  };

  // Runs after every render: the field already holds the value that stays in it.
  useEffect(() => returnFocus(field));

  useEffect(() => {
    if (isAsking && isByKeyboardRef.current) {
      renameRef.current?.focus();
    }
  }, [isAsking]);

  useFlushOnLeave({
    path,
    draft,
    current,
    groupSize,
    isAsking,
    fix: context.fixMessage,
    setAsking,
  });

  // A click or focus outside the question means Revert and still lands where it was aimed.
  // `watchOutside` ignores the window close question.
  useEffect(() => {
    if (!isAsking) {
      return;
    }

    return watchOutside(boxRef, () => {
      isInQuestionRef.current = false; // The click itself places the focus
      setDraft(current);
      setAsking(false);
    });
  }, [isAsking, current]);

  return { field, boxRef, inputRef, renameRef };
}

function returnFocus({
  isAsking,
  inputRef,
  isInQuestionRef,
  refocusRef,
}: CommitFieldContext): void {
  // A value change removed the question while its button had focus: focus the field, as after an answer.
  const how =
    refocusRef.current ?? (!isAsking && isInQuestionRef.current ? COMMIT_REFOCUS.end : null);

  if (!isAsking) {
    isInQuestionRef.current = false;
  }

  const input = inputRef.current;

  if (how === null || input === null) {
    return;
  }

  refocusRef.current = null;
  input.focus();

  if (how === COMMIT_REFOCUS.select) {
    input.select();
  } else {
    input.setSelectionRange(input.value.length, input.value.length);
  }
}

// The field can go away without a blur: new selection, view unmount, Ctrl+S, window close.
// One connection: commit. More: leaving drops the draft as Revert does, saving asks the question.
function useFlushOnLeave(pending: PendingCommit): void {
  const latest = useRef(pending);

  useEffect(() => {
    latest.current = pending;
  });

  useEffect(() => {
    const flush = (reason: DraftFlushReason) => flushPending(latest.current, reason);
    const unregister = registerDraftFlusher(flush);

    return () => {
      unregister();
      flush(DRAFT_FLUSH_REQUEST.leave);
    };
  }, []);
}

function flushPending(pending: PendingCommit, reason: DraftFlushReason): void {
  if (pending.isAsking || pending.draft === pending.current) {
    return;
  }

  if (pending.groupSize <= 1) {
    pending.fix(pending.path, pending.draft);
  } else if (reason === DRAFT_FLUSH_REQUEST.save) {
    pending.setAsking(true);
  }
}

function watchOutside(box: RefObject<HTMLDivElement | null>, dismiss: () => void): () => void {
  const outside = (event: Event) => {
    if (hasHeldDrafts()) {
      return;
    }

    if (event.target instanceof Node && box.current?.contains(event.target)) {
      return;
    }

    dismiss();
  };

  document.addEventListener(DOM_EVENT.pointerdown, outside);
  document.addEventListener(DOM_EVENT.focusin, outside);

  return () => {
    document.removeEventListener(DOM_EVENT.pointerdown, outside);
    document.removeEventListener(DOM_EVENT.focusin, outside);
  };
}

function revertDraft(field: CommitFieldContext): void {
  field.setDraft(field.current);
  field.setAsking(false);
  field.refocusRef.current = null;
}

export function revertDraftAndSelect(field: CommitFieldContext): void {
  revertDraft(field);
  field.refocusRef.current = COMMIT_REFOCUS.select;
}

export function applyDraft(field: CommitFieldContext): void {
  field.setAsking(false);
  field.refocusRef.current = COMMIT_REFOCUS.end;

  if (field.draft !== field.current) {
    field.context.fixMessage(field.path, field.draft);
  }
}

function commitDraft(field: CommitFieldContext): void {
  if (field.draft === field.current) {
    return;
  }

  if (field.groupSize > 1) {
    field.setAsking(true);
  } else {
    field.context.fixMessage(field.path, field.draft);
  }
}

export function handleFieldBlur(field: CommitFieldContext): void {
  if (!field.isAsking && !(field.groupSize > 1 && hasHeldDrafts())) {
    commitDraft(field);
  }
}

export function handleFieldKeyDown(
  field: CommitFieldContext,
  event: KeyboardEvent<HTMLInputElement>,
): void {
  // A key press of IME composition belongs to the input method, not to the field.
  if (isComposingKey(event)) {
    return;
  }

  field.isByKeyboardRef.current =
    event.key === KEYBOARD_KEY.tab || event.key === KEYBOARD_KEY.enter;

  if (event.key === KEYBOARD_KEY.enter) {
    handleEnterKey(field, event);
  } else if (
    event.key === KEYBOARD_KEY.escape &&
    (field.isAsking || field.draft !== field.current)
  ) {
    event.preventDefault();
    revertDraft(field);
  }
}

function handleEnterKey(field: CommitFieldContext, event: KeyboardEvent<HTMLInputElement>): void {
  event.preventDefault();

  // Auto-repeat does not answer the question: a person holding Enter has not seen it yet.
  if (event.repeat) {
    return;
  }

  if (field.isAsking) {
    applyDraft(field);
  } else {
    commitDraft(field);
  }
}

export function handleQuestionKeyDown(field: CommitFieldContext, event: KeyboardEvent): void {
  if (event.key !== KEYBOARD_KEY.escape) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  revertDraftAndSelect(field);
}
