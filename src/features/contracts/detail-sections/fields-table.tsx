import type { ReactNode } from 'react';
import type { FieldsTableProps } from '../../../common/types/features/contracts/contract-detail';
import type { Translate } from '../../../common/types/features/contracts/translate';
import type { DataTableRow } from '../../../common/types/ui/data-table';
import { partKeys } from '../../../model/contracts';
import { DataTable } from '../../../ui/components/data-table';
import { Icon } from '../../../ui/components/icon';
import { fieldName } from '../detail-model';
import { requireAt } from '../require-at';

function requiredMark(isRequired: boolean | undefined, t: Translate): ReactNode {
  if (!isRequired) {
    return null;
  }

  return (
    <span>
      <Icon name="check" size="xs" aria-hidden="true" className="text-success" />
      <span className="sr-only">{t('field.requiredA11y')}</span>
    </span>
  );
}

export function FieldsTable({ item, t }: FieldsTableProps) {
  // id части может повториться (файл правили руками или слили), а ключ строки - нет.
  const keys = partKeys(item.fields.map((field) => field.id));
  const rows: DataTableRow[] = item.fields.map((field, i) => {
    const name = fieldName(field.name);

    return {
      key: requireAt(keys, i),
      depth: name.depth,
      cells: {
        name: (
          <>
            {name.parent === '' ? null : <span className="text-faint">{name.parent}</span>}
            {name.leaf}
          </>
        ),
        type: field.type,
        required: requiredMark(field.required, t),
        description: field.description ?? '',
      },
    };
  });

  return (
    <DataTable
      label={t(item.label)}
      columns={[
        { key: 'name', header: t('field.name'), mono: true },
        { key: 'type', header: t('field.type'), mono: true, width: '110px' },
        { key: 'required', header: t('field.required'), width: '64px' },
        { key: 'description', header: t('field.description'), muted: true },
      ]}
      rows={rows}
    />
  );
}
