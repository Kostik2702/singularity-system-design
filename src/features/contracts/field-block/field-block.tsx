import type { FieldRowData, FieldViewProps } from '@/common/types/features/contracts/edit-fields';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit-context';
import { pathKey, str } from '@/features/contracts/edit-support';
import { NO_WARNINGS } from '@/features/contracts/field-shared';
import { partRows } from '@/features/contracts/part-cards';
import { FieldBlockView } from './field-block-view';

/** Блок полей: таблица правки с подписями колонок, скрытыми у ячеек, и «Добавить поле» (ux.md §2.3, п. 4). */
export function FieldBlock({ path, label }: Pick<FieldViewProps, 'path' | 'label'>) {
  const own = pathKey(path).slice(0, -1);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    fields: partRows(data.raw, path).map(({ part: field, at, key }): FieldRowData => ({
      at,
      key,
      name: str(field['name']),
      type: str(field['type']),
      required: field['required'] === true,
      description: str(field['description']),
    })),
    deferred: data.queue !== null,
    warnings:
      data.warnings.length === 0
        ? NO_WARNINGS
        : data.warnings.filter((warning) => pathKey(warning.path as ContractPath).startsWith(own)),
  }));

  return <FieldBlockView path={path} label={label} commands={commands} {...view} />;
}
