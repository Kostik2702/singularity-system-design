import type { TextFieldProps } from '@/common/types/features/contracts/edit-fields';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit-context';
import { getAt, pathKey, str } from '@/features/contracts/edit-support';
import { warningsAt } from '@/features/contracts/field-shared';
import { TextFieldView } from './text-field-view';

/** Что стоит в поле: у числового только число, у остальных - строка значения. */
function inputText(raw: unknown, isNumeric: boolean | undefined): string {
  if (!isNumeric) {
    return str(raw);
  }

  return typeof raw === 'number' ? String(raw) : '';
}

export function TextField({ path, label, mono, hideLabel, numeric, placeholder }: TextFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => {
    const at = getAt(data.raw, path);

    return {
      deferred: !numeric && data.queue !== null,
      value: inputText(at, numeric),
      first: key === data.firstKey,
      warnings: warningsAt(data.warnings, path),
    };
  });

  return (
    <TextFieldView
      path={path}
      label={label}
      mono={mono}
      hideLabel={hideLabel}
      numeric={numeric}
      placeholder={placeholder}
      commands={commands}
      {...view}
    />
  );
}
