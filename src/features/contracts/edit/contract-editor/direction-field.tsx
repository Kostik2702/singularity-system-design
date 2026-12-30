import type { FieldViewProps } from '@/common/types/features/contracts/edit/edit-fields';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit/edit-context';
import { SegmentedField } from '@/features/contracts/edit/fields';

export function DirectionField({ path }: Pick<FieldViewProps, 'path'>) {
  const names = useEditSelect((data) => ({ from: data.edge.from.name, to: data.edge.to.name }));
  const { t } = useEditCommands();

  return (
    <SegmentedField
      path={path}
      label={t('form.direction')}
      options={[
        { value: MESSAGE_DIRECTION.forward, label: `${names.from} → ${names.to}` },
        { value: MESSAGE_DIRECTION.backward, label: `${names.to} → ${names.from}` },
      ]}
    />
  );
}
