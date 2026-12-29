import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { DraftFlushReason } from '../../../common/types/features/contracts/draft-flush';
import type {
  CommitFieldContext,
  CommitRefocus,
  PendingCommit,
} from '../../../common/types/features/contracts/queue-fields';
import type { ContractPath } from '../../../common/types/model/contracts/contract-path';
import { COMMIT_REFOCUS } from '../../../common/constants/features/commit-refocus';
import { DRAFT_FLUSH_REQUEST } from '../../../common/constants/features/draft-flush-request';
import { DOM_EVENT } from '../../../common/constants/shared/dom-event';
import { KEYBOARD_KEY } from '../../../common/constants/shared/keyboard-key';
import { isComposingKey } from '../../../ui/components/input';
import { draftsHeld, registerDraftFlusher } from '../draft-flush';
import { useEdit } from '../edit-context';
import { getAt, str } from '../edit-support';

/** Черновик поля, вопрос о переименовании и перенос фокуса вокруг него (см. `CommitField`). */
export function useCommitField(path: ContractPath) {
  const ctx = useEdit();
  const current = str(getAt(ctx.raw, path));
  const [draft, setDraft] = useState(current);
  const [seen, setSeen] = useState(current);
  const [asking, setAsking] = useState(false);

  if (current !== seen) {
    // значение в модели изменилось (отмена, правка группы): черновик следует за ним, вопрос о нём снят
    setSeen(current);
    setDraft(current);
    setAsking(false);
  }

  const groupSize = ctx.queue?.groupSize ?? 1;
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const renameRef = useRef<HTMLButtonElement>(null);
  const byKeyboardRef = useRef(false);
  // Фокус на кнопке вопроса. О снятии вопроса React как об уходе фокуса не сообщает: здесь остаётся true.
  const inQuestionRef = useRef(false);
  // Ответ на вопрос возвращает фокус в поле: «Вернуть» выделяет значение, «Переименовать» ставит курсор в конец.
  const refocusRef = useRef<CommitRefocus | null>(null);
  const field: CommitFieldContext = {
    ctx,
    path,
    current,
    draft,
    asking,
    groupSize,
    setDraft,
    setAsking,
    inputRef,
    byKeyboardRef,
    inQuestionRef,
    refocusRef,
  };

  // После отрисовки: в поле уже то значение, что останется в нём.
  useEffect(() => returnFocus(field));
  useEffect(() => {
    if (asking && byKeyboardRef.current) {
      renameRef.current?.focus();
    }
  }, [asking]);
  useFlushOnLeave({ path, draft, current, groupSize, asking, fix: ctx.fixMessage, setAsking });
  // Клик мимо при открытом вопросе - «Вернуть»; переход при этом выполняется. Не при вопросе о закрытии окна.
  useEffect(() => {
    if (!asking) {
      return;
    }

    return watchOutside(boxRef, () => {
      inQuestionRef.current = false; // фокус ставит сам щелчок
      setDraft(current);
      setAsking(false);
    });
  }, [asking, current]);

  return { field, boxRef, inputRef, renameRef };
}

function returnFocus({ asking, inputRef, inQuestionRef, refocusRef }: CommitFieldContext): void {
  // Вопрос снят сменой значения, пока фокус стоял на его кнопке: дальше фокус в поле, как после ответа.
  const how = refocusRef.current ?? (!asking && inQuestionRef.current ? COMMIT_REFOCUS.end : null);

  if (!asking) {
    inQuestionRef.current = false;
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

// Поле исчезает или уходит без blur (смена выделения, размонтирование вида, Ctrl+S, закрытие окна): FR-98.
// Одна связь - фиксация; больше - при переходе как «Вернуть» (черновик пропадает), при Ctrl+S - вопрос.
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
  if (pending.asking || pending.draft === pending.current) {
    return;
  }

  if (pending.groupSize <= 1) {
    pending.fix(pending.path, pending.draft);
  } else if (reason === DRAFT_FLUSH_REQUEST.save) {
    pending.setAsking(true);
  }
}

/** Зовёт `dismiss` на щелчок или фокус вне `box`; возвращает снятие подписки. */
function watchOutside(box: RefObject<HTMLDivElement | null>, dismiss: () => void): () => void {
  const outside = (event: Event) => {
    if (draftsHeld()) {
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

/** Revert: the draft equals the model again, the focus stays where it is. */
function revertDraft(field: CommitFieldContext): void {
  field.setDraft(field.current);
  field.setAsking(false);
  field.refocusRef.current = null;
}

/** Revert asked for by the user from the question: the focus returns to the field with the value selected. */
export function revertDraftAndSelect(field: CommitFieldContext): void {
  revertDraft(field);
  field.refocusRef.current = COMMIT_REFOCUS.select;
}

/** «Переименовать». */
export function applyDraft(field: CommitFieldContext): void {
  field.setAsking(false);
  field.refocusRef.current = COMMIT_REFOCUS.end;

  if (field.draft !== field.current) {
    field.ctx.fixMessage(field.path, field.draft);
  }
}

/** Набор закончен: у сообщения на нескольких связях сперва вопрос. */
function commitDraft(field: CommitFieldContext): void {
  if (field.draft === field.current) {
    return;
  }

  if (field.groupSize > 1) {
    field.setAsking(true);
  } else {
    field.ctx.fixMessage(field.path, field.draft);
  }
}

export function handleFieldBlur(field: CommitFieldContext): void {
  if (!field.asking && !(field.groupSize > 1 && draftsHeld())) {
    commitDraft(field);
  }
}

export function handleFieldKeyDown(
  field: CommitFieldContext,
  event: KeyboardEvent<HTMLInputElement>,
): void {
  // Нажатие составного ввода (IME) принадлежит вводу, а не полю.
  if (isComposingKey(event)) {
    return;
  }

  field.byKeyboardRef.current = event.key === KEYBOARD_KEY.tab || event.key === KEYBOARD_KEY.enter;

  if (event.key === KEYBOARD_KEY.enter) {
    handleEnterKey(field, event);
  } else if (event.key === KEYBOARD_KEY.escape && (field.asking || field.draft !== field.current)) {
    event.preventDefault();
    revertDraft(field);
  }
}

function handleEnterKey(field: CommitFieldContext, event: KeyboardEvent<HTMLInputElement>): void {
  event.preventDefault();

  // Автоповтор не отвечает на вопрос: человек, который держит Enter, его ещё не видел.
  if (event.repeat) {
    return;
  }

  if (field.asking) {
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
