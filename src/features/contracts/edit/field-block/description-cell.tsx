import type { DescriptionCellProps } from '@/common/types/features/contracts/edit/edit-fields';
import { Textarea } from '@/ui/components/textarea';
import { useFieldText } from '@/features/contracts/edit/draft-input';
import { memoByValue } from '@/features/contracts/edit/field-shared';
import { cellPath } from './cell-path';

export const DescriptionCell = memoByValue(function DescriptionCell({
  path,
  at,
  description,
  isDeferred,
  commands,
}: DescriptionCellProps) {
  const text = useFieldText(description, isDeferred, (next) =>
    commands.set(cellPath(path, at, 'description'), next),
  );

  return (
    <Textarea
      label={commands.t('field.description')}
      isLabelHidden
      shouldAutoGrow
      value={text.value}
      onChange={(event) => text.onChange(event.target.value)}
      onBlur={text.onBlur}
    />
  );
});
