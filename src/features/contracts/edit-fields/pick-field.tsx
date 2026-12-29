import type { PickFieldProps } from '@/common/types/features/contracts/edit-fields';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit-context';
import { getAt, pathKey, str } from '@/features/contracts/edit-support';
import { warningsAt } from '@/features/contracts/field-shared';
import { PickFieldView } from './pick-field-view';

export function PickField({ path, label, options, hideLabel }: PickFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    value: str(getAt(data.raw, path)),
    first: key === data.firstKey,
    warnings: warningsAt(data.warnings, path),
  }));

  return (
    <PickFieldView
      path={path}
      label={label}
      options={options}
      hideLabel={hideLabel}
      commands={commands}
      {...view}
    />
  );
}
