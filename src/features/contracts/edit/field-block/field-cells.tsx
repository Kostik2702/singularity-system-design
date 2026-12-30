import type { FieldCellsInput } from '@/common/types/features/contracts/edit/edit-fields';
import type { DataTableRow } from '@/common/types/ui/components/data-table';
import { ActionsCell } from './actions-cell';
import { DescriptionCell } from './description-cell';
import { NameCell } from './name-cell';
import { RequiredCell } from './required-cell';
import { TypeCell } from './type-cell';

export function fieldCells({
  field,
  index,
  total,
  isDeferred,
  nameWarnings,
  path,
  commands,
}: FieldCellsInput): DataTableRow['cells'] {
  const { at, name } = field;

  return {
    name: (
      <NameCell
        path={path}
        at={at}
        name={name}
        isDeferred={isDeferred}
        warnings={nameWarnings}
        commands={commands}
      />
    ),
    type: <TypeCell path={path} at={at} type={field.type} commands={commands} />,
    required: <RequiredCell path={path} at={at} required={field.required} commands={commands} />,
    description: (
      <DescriptionCell
        path={path}
        at={at}
        description={field.description}
        isDeferred={isDeferred}
        commands={commands}
      />
    ),
    actions: (
      <ActionsCell
        path={path}
        at={at}
        name={name}
        index={index}
        total={total}
        commands={commands}
      />
    ),
  };
}
