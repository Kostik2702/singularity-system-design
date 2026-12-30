import type { TextFieldProps } from '@/common/types/features/contracts/edit/edit-fields';
import { Input } from '@/ui/components/input';
import { Notice } from '@/ui/components/notice';
import { pathKey } from '@/features/contracts/edit/edit-support';
import { focusMarkOf } from '@/features/contracts/edit/field-shared';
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
  isMonospace,
}: Pick<TextFieldProps, 'path' | 'label' | 'isMonospace'>) {
  const { field, boxRef, inputRef, renameRef } = useCommitField(path);
  const { context, draft, isAsking, groupSize } = field;

  return (
    <div ref={boxRef} data-commit={pathKey(path)} className="flex flex-col gap-1">
      <Input
        ref={inputRef}
        label={label}
        value={draft}
        className={isMonospace ? 'font-mono' : undefined}
        {...focusMarkOf(pathKey(path) === context.firstKey)}
        onChange={(event) => field.setDraft(event.target.value)}
        onKeyDown={(event) => handleFieldKeyDown(field, event)}
        onBlur={() => handleFieldBlur(field)}
      />
      {groupSize > 1 && !isAsking ? (
        <span className="text-caption text-muted">
          {context.t('queue.groupHint', { count: groupSize })}
        </span>
      ) : null}
      {isAsking ? <RenameQuestion field={field} renameRef={renameRef} /> : null}
      {context.queue?.hasConflict ? (
        <Notice view="inline" tone="warning">
          {context.t('queue.conflict')}
        </Notice>
      ) : null}
      <FieldWarnings path={path} />
    </div>
  );
}
