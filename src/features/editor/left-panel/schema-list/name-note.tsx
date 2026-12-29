import type { NameNoteProps } from '../../../../common/types/features/editor/name-editor';
import { useTranslation } from '../../../../i18n';

export function NameNote({ isInvalid, isDuplicate, errorId, duplicateId }: NameNoteProps) {
  const { t } = useTranslation();

  if (isInvalid) {
    return (
      <p id={errorId} role="alert" className="text-caption text-danger">
        {t('editor.left.nameRequired')}
      </p>
    );
  }

  if (isDuplicate) {
    return (
      <p id={duplicateId} role="status" className="text-caption text-muted">
        {t('editor.left.nameDuplicate')}
      </p>
    );
  }

  return null;
}
