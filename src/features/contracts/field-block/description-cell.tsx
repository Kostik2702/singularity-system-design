import type { DescriptionCellProps } from '@/common/types/features/contracts/edit-fields';
import { Textarea } from '@/ui/components/textarea';
import { useFieldText } from '@/features/contracts/draft-input';
import { memoByValue } from '@/features/contracts/field-shared';
import { cellPath } from './cell-path';

export const DescriptionCell = memoByValue(function DescriptionCell({
  path,
  at,
  description,
  deferred,
  commands,
}: DescriptionCellProps) {
  const text = useFieldText(description, deferred, (next) =>
    commands.set(cellPath(path, at, 'description'), next),
  );

  return (
    <Textarea
      label={commands.t('field.description')}
      hideLabel
      autoGrow
      value={text.value}
      onChange={(event) => text.onChange(event.target.value)}
      onBlur={text.onBlur}
    />
  );
});
