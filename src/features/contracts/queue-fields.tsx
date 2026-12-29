import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { DraftFlushReason } from '../../common/types/features/contracts/draft-flush';
import type { QueueRole } from '../../common/types/model/contracts/queue';
import type { TextFieldProps } from '../../common/types/features/contracts/edit-fields';
import type { ValueOf } from '../../common/types/shared/value-of';
import { DRAFT_FLUSH_REQUEST } from '../../common/constants/features/draft-flush-request';
import { DOM_EVENT } from '../../common/constants/shared/dom-event';
import { KEYBOARD_KEY } from '../../common/constants/shared/keyboard-key';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { QUEUE_ROLE } from '../../common/constants/model/queue-role';
import { directionFor, queueRole } from '../../model/contracts';
import { Button } from '../../ui/components/button';
import { Input, isComposingKey } from '../../ui/components/input';
import { Notice } from '../../ui/components/notice';
import { SegmentedControl } from '../../ui/components/segmented';
import { useEdit } from './edit-context';
import { FieldWarnings } from './edit-fields';
import { draftsHeld, registerDraftFlusher } from './draft-flush';
import { getAt, pathKey, str } from './edit-support';

/** How the cursor comes back to a field. */
const REFOCUS = {
  select: 'select',
  end: 'end',
} as const;

/**
 * Имя и канал сообщения очереди (ux.md §2.3, Н-2 вариант B): значение живёт в черновике поля и уходит в модель
 * одной командой при уходе с поля (Tab, Enter, клик мимо). У сообщения на нескольких связях под полем встаёт вопрос
 * «Переименовать сообщение на N связях?»: «Переименовать» (Enter) / «Вернуть» (Esc); уход с открытого вопроса - «Вернуть».
 */
export function CommitField({
  path,
  label,
  mono,
}: Pick<TextFieldProps, 'path' | 'label' | 'mono'>) {
  const ctx = useEdit();
  const { t, queue } = ctx;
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

  const groupSize = queue?.groupSize ?? 1;
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const renameRef = useRef<HTMLButtonElement>(null);
  const byKeyboard = useRef(false);
  // Фокус на кнопке вопроса. О снятии вопроса React как об уходе фокуса не сообщает: здесь остаётся true.
  const inQuestion = useRef(false);

  // Ответ на вопрос возвращает фокус в поле: «Вернуть» выделяет значение, «Переименовать» ставит курсор в конец.
  const refocus = useRef<ValueOf<typeof REFOCUS> | null>(null);
  const revert = (focus: boolean) => {
    setDraft(current);
    setAsking(false);
    refocus.current = focus ? REFOCUS.select : null;
  };

  // После отрисовки: в поле уже то значение, что останется в нём.
  useEffect(() => {
    // Вопрос снят сменой значения, пока фокус стоял на его кнопке: дальше фокус в поле, как после ответа.
    const how = refocus.current ?? (!asking && inQuestion.current ? REFOCUS.end : null);

    if (!asking) {
      inQuestion.current = false;
    }

    const input = inputRef.current;

    if (how === null || input === null) {
      return;
    }

    refocus.current = null;
    input.focus();

    if (how === REFOCUS.select) {
      input.select();
    } else {
      input.setSelectionRange(input.value.length, input.value.length);
    }
  });
  const apply = () => {
    setAsking(false);
    refocus.current = REFOCUS.end;

    if (draft !== current) {
      ctx.fixMessage(path, draft);
    }
  };

  const leave = () => {
    if (draft === current) {
      return;
    }

    if (groupSize > 1) {
      setAsking(true);
    } else {
      ctx.fixMessage(path, draft);
    }
  };

  useEffect(() => {
    if (asking && byKeyboard.current) {
      renameRef.current?.focus();
    }
  }, [asking]);

  // Поле исчезает или уходит без blur (смена выделения, размонтирование вида, Ctrl+S, закрытие окна): FR-98.
  // Одна связь - фиксация; больше - при переходе как «Вернуть» (черновик пропадает), при Ctrl+S - вопрос.
  const latest = useRef({ path, draft, current, groupSize, asking, fix: ctx.fixMessage });

  useEffect(() => {
    latest.current = { path, draft, current, groupSize, asking, fix: ctx.fixMessage };
  });
  useEffect(() => {
    const flush = (reason: DraftFlushReason) => {
      const now = latest.current;

      if (now.asking || now.draft === now.current) {
        return;
      }

      if (now.groupSize <= 1) {
        now.fix(now.path, now.draft);
      } else if (reason === DRAFT_FLUSH_REQUEST.save) {
        setAsking(true);
      }
    };

    const unregister = registerDraftFlusher(flush);

    return () => {
      unregister();
      flush(DRAFT_FLUSH_REQUEST.leave);
    };
  }, []);

  // Клик мимо при открытом вопросе - «Вернуть»; переход при этом выполняется. Не при вопросе о закрытии окна.
  useEffect(() => {
    if (!asking) {
      return;
    }

    const outside = (event: Event) => {
      if (draftsHeld()) {
        return;
      }

      if (event.target instanceof Node && boxRef.current?.contains(event.target)) {
        return;
      }

      inQuestion.current = false; // фокус ставит сам щелчок
      setDraft(current);
      setAsking(false);
    };

    document.addEventListener(DOM_EVENT.pointerdown, outside);
    document.addEventListener(DOM_EVENT.focusin, outside);

    return () => {
      document.removeEventListener(DOM_EVENT.pointerdown, outside);
      document.removeEventListener(DOM_EVENT.focusin, outside);
    };
  }, [asking, current]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Нажатие составного ввода (IME) принадлежит вводу, а не полю.
    if (isComposingKey(event)) {
      return;
    }

    byKeyboard.current = event.key === KEYBOARD_KEY.tab || event.key === KEYBOARD_KEY.enter;

    if (event.key === KEYBOARD_KEY.enter) {
      event.preventDefault();

      // Автоповтор не отвечает на вопрос: человек, который держит Enter, его ещё не видел.
      if (event.repeat) {
        return;
      }

      if (asking) {
        apply();
      } else if (draft === current) {
        return;
      } else if (groupSize > 1) {
        setAsking(true);
      } else {
        ctx.fixMessage(path, draft);
      }
    } else if (event.key === KEYBOARD_KEY.escape && (asking || draft !== current)) {
      event.preventDefault();
      revert(false);
    }
  };

  const showConflict = queue?.conflict === true && str(ctx.raw['name']).trim() !== '';

  return (
    <div ref={boxRef} data-commit={pathKey(path)} className="flex flex-col gap-1">
      <Input
        ref={inputRef}
        label={label}
        value={draft}
        className={mono ? 'font-mono' : undefined}
        {...(pathKey(path) === ctx.firstKey ? { 'data-focus': 'field' } : {})}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (!asking && !(groupSize > 1 && draftsHeld())) {
            leave();
          }
        }}
      />
      {groupSize > 1 && !asking ? (
        <span className="text-caption text-muted">
          {t('queue.groupHint', { count: groupSize })}
        </span>
      ) : null}
      {asking ? (
        <div
          role="group"
          aria-label={t('queue.renameQuestion', { count: groupSize })}
          onFocus={() => {
            inQuestion.current = true;
          }}
          onBlur={() => {
            inQuestion.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key !== KEYBOARD_KEY.escape) {
              return;
            }

            e.preventDefault();
            e.stopPropagation();
            revert(true);
          }}
        >
          <Notice view="inline" tone="info">
            <span className="flex flex-col gap-2">
              <span>{t('queue.renameQuestion', { count: groupSize })}</span>
              <span className="flex gap-2">
                <Button ref={renameRef} size="xs" variant="primary" onClick={apply}>
                  {t('queue.rename')}
                </Button>
                <Button size="xs" onClick={() => revert(true)}>
                  {t('queue.revert')}
                </Button>
              </span>
            </span>
          </Notice>
        </div>
      ) : null}
      {showConflict ? (
        <Notice view="inline" tone="warning">
          {t('queue.conflict')}
        </Notice>
      ) : null}
      <FieldWarnings path={path} />
    </div>
  );
}

/** Роль участника на этой связи: «публикует» / «читает»; это направление сообщения, только этой связи (FR-68). */
export function RoleField() {
  const ctx = useEdit();
  const { t, queue } = ctx;

  if (queue === null) {
    return null;
  }

  const direction =
    ctx.raw['direction'] === MESSAGE_DIRECTION.backward
      ? MESSAGE_DIRECTION.backward
      : MESSAGE_DIRECTION.forward;
  const label = t('form.role', { node: queue.participant });

  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1">
      <span aria-hidden="true" className="text-caption text-muted">
        {label}
      </span>
      <SegmentedControl<QueueRole>
        aria-label={label}
        options={[
          { value: QUEUE_ROLE.publishes, label: t('role.publishes') },
          { value: QUEUE_ROLE.reads, label: t('role.reads') },
        ]}
        value={queueRole(direction, queue.end)}
        onValueChange={(role) => ctx.set(['direction'], directionFor(role, queue.end))}
      />
    </div>
  );
}

/** Общее сообщение (FR-70) и «описание подставлено» (FR-71): уведомления над полями. */
export function QueueNotices() {
  const { t, queue } = useEdit();

  if (queue === null) {
    return null;
  }

  return (
    <>
      {queue.groupSize > 1 ? (
        <Notice view="inline" tone="info">
          {t('queue.sharedUsage', { count: queue.groupSize })}
        </Notice>
      ) : null}
      {queue.joined ? (
        <Notice view="inline" tone="info">
          {t('queue.joined')}
        </Notice>
      ) : null}
    </>
  );
}
