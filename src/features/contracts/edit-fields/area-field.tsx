import type { AreaFieldProps } from '@/common/types/features/contracts/edit-fields';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit-context';
import { getAt, pathKey, str } from '@/features/contracts/edit-support';
import { warningsAt } from '@/features/contracts/field-shared';
import { AreaFieldView } from './area-field-view';

export function AreaField({ path, label, mono, rows }: AreaFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    deferred: data.queue !== null,
    value: str(getAt(data.raw, path)),
    first: key === data.firstKey,
    warnings: warningsAt(data.warnings, path),
  }));

  return (
    <AreaFieldView
      path={path}
      label={label}
      mono={mono}
      rows={rows}
      commands={commands}
      {...view}
    />
  );
}
