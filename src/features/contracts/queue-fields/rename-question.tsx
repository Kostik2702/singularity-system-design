import type { RenameQuestionProps } from '../../../common/types/features/contracts/queue-fields';
import { Button } from '../../../ui/components/button';
import { Notice } from '../../../ui/components/notice';
import { applyDraft, handleQuestionKeyDown, revertDraftAndSelect } from './use-commit-field';

/** Вопрос «Переименовать сообщение на N связях?» под полем. */
export function RenameQuestion({ field, renameRef }: RenameQuestionProps) {
  const { ctx, groupSize, inQuestionRef } = field;
  const { t } = ctx;

  function handleFocus() {
    inQuestionRef.current = true;
  }

  function handleBlur() {
    inQuestionRef.current = false;
  }

  return (
    <div
      role="group"
      aria-label={t('queue.renameQuestion', { count: groupSize })}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={(event) => handleQuestionKeyDown(field, event)}
    >
      <Notice view="inline" tone="info">
        <span className="flex flex-col gap-2">
          <span>{t('queue.renameQuestion', { count: groupSize })}</span>
          <span className="flex gap-2">
            <Button ref={renameRef} size="xs" variant="primary" onClick={() => applyDraft(field)}>
              {t('queue.rename')}
            </Button>
            <Button size="xs" onClick={() => revertDraftAndSelect(field)}>
              {t('queue.revert')}
            </Button>
          </span>
        </span>
      </Notice>
    </div>
  );
}
