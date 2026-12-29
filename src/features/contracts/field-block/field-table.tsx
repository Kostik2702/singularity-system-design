import type { FieldTableProps } from '../../../common/types/features/contracts/edit-fields';
import { DataTable } from '../../../ui/components/data-table';

export function FieldTable({ label, rows, t }: FieldTableProps) {
  if (rows.length === 0) {
    return null;
  }

  return (
    <DataTable
      label={label}
      columns={[
        { key: 'name', header: t('field.name'), width: '24%' },
        { key: 'type', header: t('field.type'), width: '120px' },
        { key: 'required', header: t('field.required'), width: '64px' },
        { key: 'description', header: t('field.description') },
        { key: 'actions', header: t('field.actions'), headerHidden: true, width: '84px' },
      ]}
      rows={rows}
    />
  );
}
