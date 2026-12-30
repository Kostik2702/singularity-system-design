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
 * A queue message name or channel is typed into a draft and written by one command on leaving.
 * A message shared by several connections asks first. See docs/code/contracts-editing.md.
 */
export function CommitField({
  path,
  label,
  isMono,
}: Pick<TextFieldProps, 'path' | 'label' | 'isMono'>) {
  const { field, boxRef, inputRef, renameRef } = useCommitField(path);
  const { ctx, draft, isAsking, groupSize } = field;

  return (
    <div ref={boxRef} data-commit={pathKey(path)} className="flex flex-col gap-1">
      <Input
        ref={inputRef}
        label={label}
        value={draft}
        className={isMono ? 'font-mono' : undefined}
        {...focusMarkOf(pathKey(path) === ctx.firstKey)}
        onChange={(event) => field.setDraft(event.target.value)}
        onKeyDown={(event) => handleFieldKeyDown(field, event)}
        onBlur={() => handleFieldBlur(field)}
      />
      {groupSize > 1 && !isAsking ? (
        <span className="text-caption text-muted">
          {ctx.t('queue.groupHint', { count: groupSize })}
        </span>
      ) : null}
      {isAsking ? <RenameQuestion field={field} renameRef={renameRef} /> : null}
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
  return queue?.hasConflict === true && str(raw['name']).trim() !== '';
}
