import type { DetailCodesViewProps } from '../../../common/types/features/contracts/contract-detail';
import { partKeys } from '../../../model/contracts';
import { DataTable } from '../../../ui/components/data-table';
import { Tag } from '../../../ui/components/tag';
import { requireAt } from '../require-at';

export function CodesView({ item, t }: DetailCodesViewProps) {
  const keys = partKeys(item.rows.map((row) => row.key));

  return (
    <DataTable
      label={t('field.code')}
      columns={[
        { key: 'code', header: t('field.code'), mono: true, width: '160px' },
        { key: 'description', header: t('field.description'), muted: true },
      ]}
      rows={item.rows.map((row, i) => ({
        key: requireAt(keys, i),
        cells: {
          code: row.code.trim() === '' ? null : <Tag tone="danger">{row.code}</Tag>,
          description: row.description,
        },
      }))}
    />
  );
}
