import type { NewSchemaEditorProps } from '../../../../common/types/features/editor/new-schema';
import { useTranslation } from '../../../../i18n';
import { NameEditor } from './name-editor';
import { suggestedName } from './schema-names';

export function NewSchemaEditor({ names, onSubmit, onCancel, onLeaving }: NewSchemaEditorProps) {
  const { t } = useTranslation();

  function nameNumbered(number: number) {
    return t('editor.left.newDiagramName', { n: number });
  }

  return (
    <NameEditor
      initial={suggestedName(names, nameNumbered)}
      otherNames={names}
      onSubmit={onSubmit}
      onCancel={onCancel}
      onLeaving={onLeaving}
    />
  );
}
