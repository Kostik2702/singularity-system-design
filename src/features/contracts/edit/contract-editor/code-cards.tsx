import type { FieldViewProps } from '@/common/types/features/contracts/edit/edit-fields';
import { useEditCommands } from '@/features/contracts/edit/edit-context';
import { PartCards, TextField, newPartId } from '@/features/contracts/edit/fields';

export function CodeCards({ path }: Pick<FieldViewProps, 'path'>) {
  const { t } = useEditCommands();

  return (
    <PartCards
      path={path}
      titleKey="part.error"
      deleteKey="deleteError"
      addKey="addError"
      make={() => ({ id: newPartId() })}
    >
      {(at) => (
        <>
          <TextField path={at('code')} label={t('field.code')} isMonospace />
          <TextField path={at('description')} label={t('field.description')} />
        </>
      )}
    </PartCards>
  );
}
