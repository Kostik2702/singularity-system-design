import type { RequiredCellProps } from '@/common/types/features/contracts/edit/edit-fields';
import { Switch } from '@/ui/components/switch';
import { memoByValue } from '@/features/contracts/edit/field-shared';
import { cellPath } from './cell-path';

export const RequiredCell = memoByValue(function RequiredCell({
  path,
  at,
  required,
  commands,
}: RequiredCellProps) {
  return (
    <Switch
      size="sm"
      aria-label={commands.t('field.required')}
      className="my-2 align-top"
      checked={required}
      onCheckedChange={(isOn) =>
        commands.set(cellPath(path, at, 'required'), isOn ? true : undefined)
      }
    />
  );
});
