import type { RenameQuestionProps } from '../../common/types/features/contracts/queue-fields';
import type { ContractEditContext } from '../../common/types/features/contracts/edit-context';
import type { QueueRole } from '../../common/types/model/contracts/queue';
import type { TextFieldProps } from '../../common/types/features/contracts/edit-fields';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { QUEUE_ROLE } from '../../common/constants/model/queue-role';
import { directionFor, queueRole } from '../../model/contracts';
import { Button } from '../../ui/components/button';
import { Input } from '../../ui/components/input';
import { Notice } from '../../ui/components/notice';
import { SegmentedControl } from '../../ui/components/segmented';
import { useEdit } from './edit-context';
import { FieldWarnings } from './edit-fields';
import { pathKey, str } from './edit-support';
import {
  applyDraft,
  handleFieldBlur,
  handleFieldKeyDown,
  handleQuestionKeyDown,
  revertDraft,
  useCommitField,
} from './use-commit-field';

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
  const { field, boxRef, inputRef, renameRef } = useCommitField(path);
  const { ctx, draft, asking, groupSize } = field;

  return (
    <div ref={boxRef} data-commit={pathKey(path)} className="flex flex-col gap-1">
      <Input
        ref={inputRef}
        label={label}
        value={draft}
        className={mono ? 'font-mono' : undefined}
        {...(pathKey(path) === ctx.firstKey ? { 'data-focus': 'field' } : {})}
        onChange={(event) => field.setDraft(event.target.value)}
        onKeyDown={(event) => handleFieldKeyDown(field, event)}
        onBlur={() => handleFieldBlur(field)}
      />
      {groupSize > 1 && !asking ? (
        <span className="text-caption text-muted">
          {ctx.t('queue.groupHint', { count: groupSize })}
        </span>
      ) : null}
      {asking ? <RenameQuestion field={field} renameRef={renameRef} /> : null}
      {hasNameConflict(ctx) ? (
        <Notice view="inline" tone="warning">
          {ctx.t('queue.conflict')}
        </Notice>
      ) : null}
      <FieldWarnings path={path} />
    </div>
  );
}

function hasNameConflict({ queue, raw }: ContractEditContext): boolean {
  return queue?.conflict === true && str(raw['name']).trim() !== '';
}

/** Вопрос «Переименовать сообщение на N связях?» под полем. */
function RenameQuestion({ field, renameRef }: RenameQuestionProps) {
  const { ctx, groupSize, inQuestionRef } = field;
  const { t } = ctx;

  return (
    <div
      role="group"
      aria-label={t('queue.renameQuestion', { count: groupSize })}
      onFocus={() => {
        inQuestionRef.current = true;
      }}
      onBlur={() => {
        inQuestionRef.current = false;
      }}
      onKeyDown={(event) => handleQuestionKeyDown(field, event)}
    >
      <Notice view="inline" tone="info">
        <span className="flex flex-col gap-2">
          <span>{t('queue.renameQuestion', { count: groupSize })}</span>
          <span className="flex gap-2">
            <Button ref={renameRef} size="xs" variant="primary" onClick={() => applyDraft(field)}>
              {t('queue.rename')}
            </Button>
            <Button size="xs" onClick={() => revertDraft(field, true)}>
              {t('queue.revert')}
            </Button>
          </span>
        </span>
      </Notice>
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
