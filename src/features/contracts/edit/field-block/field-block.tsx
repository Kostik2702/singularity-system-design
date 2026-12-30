import type {
  FieldRowData,
  FieldViewProps,
} from '@/common/types/features/contracts/edit/edit-fields';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit/edit-context';
import { pathKey, textOf } from '@/features/contracts/edit/edit-support';
import { NO_WARNINGS } from '@/features/contracts/edit/field-shared';
import { partRows } from '@/features/contracts/edit/part-cards';
import { FieldBlockView } from './field-block-view';

export function FieldBlock({ path, label }: Pick<FieldViewProps, 'path' | 'label'>) {
  const own = pathKey(path).slice(0, -1);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    fields: partRows(data.raw, path).map(({ part: field, at, key }): FieldRowData => ({
      at,
      key,
      name: textOf(field['name']),
      type: textOf(field['type']),
      required: field['required'] === true,
      description: textOf(field['description']),
    })),
    isDeferred: data.queue !== null,
    warnings:
      data.warnings.length === 0
        ? NO_WARNINGS
        : data.warnings.filter((warning) => pathKey(warning.path as ContractPath).startsWith(own)),
  }));

  return <FieldBlockView path={path} label={label} commands={commands} {...view} />;
}
