import type { SegmentedFieldProps } from '@/common/types/features/contracts/edit/edit-fields';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit/edit-context';
import { getAt, pathKey, textOf } from '@/features/contracts/edit/edit-support';
import { SegmentedFieldView } from './seg-field-view';

export function SegmentedField({ path, label, options }: SegmentedFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    value: textOf(getAt(data.raw, path)),
    isFirst: key === data.firstKey,
  }));

  return (
    <SegmentedFieldView path={path} label={label} options={options} commands={commands} {...view} />
  );
}
