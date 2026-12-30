import type { TypeCellProps } from '@/common/types/features/contracts/edit/edit-fields';
import { FIELD_TYPES } from '@/model';
import { Select } from '@/ui/components/select';
import { memoByValue, rawOptions } from '@/features/contracts/edit/field-shared';
import { cellPath } from './cell-path';

export const TypeCell = memoByValue(function TypeCell({ path, at, type, commands }: TypeCellProps) {
  return (
    <Select
      label={commands.t('field.type')}
      isLabelHidden
      options={rawOptions(FIELD_TYPES)}
      value={type}
      onValueChange={(next) => commands.set(cellPath(path, at, 'type'), next)}
    />
  );
});
