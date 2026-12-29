import type { NameNoteProps } from '../../../../common/types/features/editor/name-editor';
import type { SchemaNameEditorProps } from '../../../../common/types/features/editor/schema-list';
import { useTranslation } from '../../../../i18n';
import { Input } from '../../../../ui/components/input';
import { handleNameBlur, handleNameKeyDown } from './name-actions';
import { NameNote } from './name-note';
import { useNameEditor } from './use-name-editor';

function noteIdOf({ isInvalid, isDuplicate, errorId, duplicateId }: NameNoteProps) {
  if (isInvalid) {
    return errorId;
  }

  return isDuplicate ? duplicateId : undefined;
}

/**
 * Строка ввода названия на месте: Enter и потеря фокуса с непустым текстом сохраняют, Escape отменяет,
 * пустое отклоняется Enter-ом и молча отменяется потерей фокуса. Пока идёт запись, поле неактивно;
 * не удалась — поле остаётся с текстом, повторный Enter повторяет.
 */
export function NameEditor(props: SchemaNameEditorProps) {
  const { t } = useTranslation();
  const { ref, context, ...shown } = useNameEditor(props);

  return (
    <div
      data-testid="schema-name-editor"
      className="flex flex-col gap-1 [&_label]:sr-only"
      aria-busy={shown.isPending || undefined}
    >
      <Input
        ref={ref}
        label={t('editor.left.diagramName')}
        placeholder={t('editor.left.diagramNamePlaceholder')}
        value={shown.value}
        disabled={shown.isPending}
        aria-invalid={shown.isInvalid || undefined}
        aria-describedby={noteIdOf(shown)}
        onChange={(event) => shown.changeValue(event.target.value)}
        onKeyDown={(event) => handleNameKeyDown(context, event)}
        onBlur={(event) => handleNameBlur(context, event)}
      />
      <NameNote
        isInvalid={shown.isInvalid}
        isDuplicate={shown.isDuplicate}
        errorId={shown.errorId}
        duplicateId={shown.duplicateId}
      />
    </div>
  );
}
