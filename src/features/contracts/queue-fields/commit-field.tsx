import type { ContractEditContext } from '@/common/types/features/contracts/edit-context';
import type { TextFieldProps } from '@/common/types/features/contracts/edit-fields';
import { Input } from '@/ui/components/input';
import { Notice } from '@/ui/components/notice';
import { pathKey, str } from '@/features/contracts/edit-support';
import { focusMarkOf } from '@/features/contracts/field-shared';
import { FieldWarnings } from './field-warnings';
import { RenameQuestion } from './rename-question';
import { handleFieldBlur, handleFieldKeyDown, useCommitField } from './use-commit-field';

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
        {...focusMarkOf(pathKey(path) === ctx.firstKey)}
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
