import type { TypeCellProps } from '../../../common/types/features/contracts/edit-fields';
import { FIELD_TYPES } from '../../../model';
import { Select } from '../../../ui/components/select';
import { memoByValue, rawOptions } from '../field-shared';
import { cellPath } from './cell-path';

export const TypeCell = memoByValue(function TypeCell({ path, at, type, commands }: TypeCellProps) {
  return (
    <Select
      label={commands.t('field.type')}
      hideLabel
      options={rawOptions(FIELD_TYPES)}
      value={type}
      onValueChange={(next) => commands.set(cellPath(path, at, 'type'), next)}
    />
  );
});
