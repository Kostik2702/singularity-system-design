import type { PickFieldProps } from '@/common/types/features/contracts/edit/edit-fields';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit/edit-context';
import { getAt, pathKey, textOf } from '@/features/contracts/edit/edit-support';
import { warningsAt } from '@/features/contracts/edit/field-shared';
import { PickFieldView } from './pick-field-view';

export function PickField({ path, label, options, isLabelHidden }: PickFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    value: textOf(getAt(data.raw, path)),
    isFirst: key === data.firstKey,
    warnings: warningsAt(data.warnings, path),
  }));

  return (
    <PickFieldView
      path={path}
      label={label}
      options={options}
      isLabelHidden={isLabelHidden}
      commands={commands}
      {...view}
    />
  );
}
