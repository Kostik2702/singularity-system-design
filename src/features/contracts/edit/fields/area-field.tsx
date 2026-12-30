import type { AreaFieldProps } from '@/common/types/features/contracts/edit/edit-fields';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit/edit-context';
import { getAt, pathKey, textOf } from '@/features/contracts/edit/edit-support';
import { warningsAt } from '@/features/contracts/edit/field-shared';
import { AreaFieldView } from './area-field-view';

export function AreaField({ path, label, isMonospace, rows }: AreaFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    isDeferred: data.queue !== null,
    value: textOf(getAt(data.raw, path)),
    isFirst: key === data.firstKey,
    warnings: warningsAt(data.warnings, path),
  }));

  return (
    <AreaFieldView
      path={path}
      label={label}
      isMonospace={isMonospace}
      rows={rows}
      commands={commands}
      {...view}
    />
  );
}
