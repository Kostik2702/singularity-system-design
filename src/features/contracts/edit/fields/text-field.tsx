import type { TextFieldProps } from '@/common/types/features/contracts/edit/edit-fields';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit/edit-context';
import { getAt, pathKey, textOf } from '@/features/contracts/edit/edit-support';
import { warningsAt } from '@/features/contracts/edit/field-shared';
import { TextFieldView } from './text-field-view';

function inputText(raw: unknown, isNumeric: boolean | undefined): string {
  if (!isNumeric) {
    return textOf(raw);
  }

  return typeof raw === 'number' ? String(raw) : '';
}

export function TextField({
  path,
  label,
  isMonospace,
  isLabelHidden,
  isNumeric,
  placeholder,
}: TextFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => {
    const at = getAt(data.raw, path);

    return {
      isDeferred: !isNumeric && data.queue !== null,
      value: inputText(at, isNumeric),
      isFirst: key === data.firstKey,
      warnings: warningsAt(data.warnings, path),
    };
  });

  return (
    <TextFieldView
      path={path}
      label={label}
      isMonospace={isMonospace}
      isLabelHidden={isLabelHidden}
      isNumeric={isNumeric}
      placeholder={placeholder}
      commands={commands}
      {...view}
    />
  );
}
