import type { SegFieldProps } from '@/common/types/features/contracts/edit-fields';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit-context';
import { getAt, pathKey, str } from '@/features/contracts/edit-support';
import { SegFieldView } from './seg-field-view';

export function SegField({ path, label, options }: SegFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    value: str(getAt(data.raw, path)),
    isFirst: key === data.firstKey,
  }));

  return <SegFieldView path={path} label={label} options={options} commands={commands} {...view} />;
}
