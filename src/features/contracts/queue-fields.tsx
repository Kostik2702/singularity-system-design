import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { directionFor, queueRole, type ContractPath, type QueueRole } from '../../model/contracts';
import { Button } from '../../ui/components/button';
import { Input } from '../../ui/components/input';
import { Notice } from '../../ui/components/notice';
import { SegmentedControl } from '../../ui/components/segmented';
import { useEdit } from './edit-context';
import { FieldWarnings } from './edit-fields';
import { draftsHeld, registerDraftFlusher, type DraftFlushReason } from './draft-flush';
import { getAt, pathKey, str } from './edit-support';

/**
 * Имя и канал сообщения очереди (ux.md §2.3, Н-2 вариант B): значение живёт в черновике поля и уходит в модель
 * одной командой при уходе с поля (Tab, Enter, клик мимо). У сообщения на нескольких связях под полем встаёт вопрос
 * «Переименовать сообщение на N связях?»: «Переименовать» (Enter) / «Вернуть» (Esc); уход с открытого вопроса - «Вернуть».
 */
export function CommitField({
  path,
  label,
  mono,
}: {
  path: ContractPath;
  label: string;
  mono?: boolean;
}) {
  const ctx = useEdit();
  const { t, queue } = ctx;
  const current = str(getAt(ctx.raw, path));
  const [draft, setDraft] = useState(current);
  const [seen, setSeen] = useState(current);
  if (current !== seen) {
    // значение в модели изменилось не здесь (отмена, правка группы): черновик следует за ним
    setSeen(current);
    setDraft(current);
  }
  const [asking, setAsking] = useState(false);
  const groupSize = queue?.groupSize ?? 1;
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const renameRef = useRef<HTMLButtonElement>(null);
  const byKeyboard = useRef(false);

  const refocus = useRef(false);
  const revert = (focus: boolean) => {
    setDraft(current);
    setAsking(false);
    refocus.current = focus;
  };
  // «Вернуть»: фокус в поле, прежнее значение выделено - после того как черновик вернулся в поле.
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    inputRef.current?.focus();
    inputRef.current?.select();
  });
  const apply = () => {
    setAsking(false);
    ctx.fixMessage(path, draft);
  };
  const leave = () => {
    if (draft === current) return;
    if (groupSize > 1) setAsking(true);
    else ctx.fixMessage(path, draft);
  };

  useEffect(() => {
    if (asking && byKeyboard.current) renameRef.current?.focus();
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
      if (now.asking || now.draft === now.current) return;
      if (now.groupSize <= 1) now.fix(now.path, now.draft);
      else if (reason === 'save') setAsking(true);
    };
    const unregister = registerDraftFlusher(flush);
    return () => {
      unregister();
      flush('leave');
    };
  }, []);

  // Клик мимо при открытом вопросе - «Вернуть»; переход при этом выполняется. Не при вопросе о закрытии окна.
  useEffect(() => {
    if (!asking) return;
    const outside = (event: Event) => {
      if (draftsHeld()) return;
      if (event.target instanceof Node && boxRef.current?.contains(event.target)) return;
      setDraft(current);
      setAsking(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [asking, current]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    byKeyboard.current = event.key === 'Tab' || event.key === 'Enter';
    if (event.key === 'Enter') {
      event.preventDefault();
      if (draft === current) return;
      if (groupSize > 1) setAsking(true);
      else ctx.fixMessage(path, draft);
    } else if (event.key === 'Escape' && draft !== current) {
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
          if (!asking && !(groupSize > 1 && draftsHeld())) leave();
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
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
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
  if (queue === null) return null;
  const direction = ctx.raw['direction'] === 'backward' ? 'backward' : 'forward';
  const label = t('form.role', { node: queue.participant });
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1">
      <span aria-hidden="true" className="text-caption text-muted">
        {label}
      </span>
      <SegmentedControl<QueueRole>
        aria-label={label}
        options={[
          { value: 'publishes', label: t('role.publishes') },
          { value: 'reads', label: t('role.reads') },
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
  if (queue === null) return null;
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
