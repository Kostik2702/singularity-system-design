import type { FieldCellsInput } from '../../../common/types/features/contracts/edit-fields';
import type { DataTableRow } from '../../../common/types/ui/data-table';
import { ActionsCell } from './actions-cell';
import { DescriptionCell } from './description-cell';
import { NameCell } from './name-cell';
import { RequiredCell } from './required-cell';
import { TypeCell } from './type-cell';

export function fieldCells({
  field,
  index,
  total,
  deferred,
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
        deferred={deferred}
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
        deferred={deferred}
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
