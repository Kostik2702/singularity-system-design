import type {
  ActionsCellProps,
  DescriptionCellProps,
  FieldCellsInput,
  NameCellProps,
  RequiredCellProps,
  TypeCellProps,
} from '../../common/types/features/contracts/edit-fields';
import type {
  ContractPath,
  ContractPartAddress,
} from '../../common/types/model/contracts/contract-path';
import type { DataTableRow } from '../../common/types/ui/data-table';
import { FIELD_TYPES } from '../../model';
import { partStep } from '../../model/contracts';
import { IconButton } from '../../ui/components/icon-button';
import { Select } from '../../ui/components/select';
import { Switch } from '../../ui/components/switch';
import { Textarea } from '../../ui/components/textarea';
import { DraftInput, useFieldText } from './draft-input';
import { WarningNotices, memoByValue, noEnterRepeat, rawOptions } from './field-shared';
import { MoveButtons, moveRow, removeRow } from './part-cards';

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

export const cellPath = (
  path: ContractPath,
  at: ContractPartAddress,
  key: string,
): ContractPath => [...path, partStep(at), key];

const NameCell = memoByValue(function NameCell({
  path,
  at,
  name,
  deferred,
  warnings,
  commands,
}: NameCellProps) {
  const { t } = commands;

  return (
    <div className="flex flex-col gap-1">
      <DraftInput
        label={t('field.name')}
        hideLabel
        className="font-mono"
        data-field-name={at}
        value={name}
        deferred={deferred}
        onCommit={(text) => commands.set(cellPath(path, at, 'name'), text)}
      />
      <WarningNotices warnings={warnings} t={t} />
    </div>
  );
});

const TypeCell = memoByValue(function TypeCell({ path, at, type, commands }: TypeCellProps) {
  return (
    <Select
      label={commands.t('field.type')}
      hideLabel
      options={rawOptions(FIELD_TYPES)}
      value={type}
      onValueChange={(next) => commands.set(cellPath(path, at, 'type'), next)}
    />
  );
});

const RequiredCell = memoByValue(function RequiredCell({
  path,
  at,
  required,
  commands,
}: RequiredCellProps) {
  return (
    <Switch
      size="sm"
      aria-label={commands.t('field.required')}
      className="my-2 align-top"
      checked={required}
      onCheckedChange={(on) => commands.set(cellPath(path, at, 'required'), on ? true : undefined)}
    />
  );
});

const DescriptionCell = memoByValue(function DescriptionCell({
  path,
  at,
  description,
  deferred,
  commands,
}: DescriptionCellProps) {
  const text = useFieldText(description, deferred, (next) =>
    commands.set(cellPath(path, at, 'description'), next),
  );

  return (
    <Textarea
      label={commands.t('field.description')}
      hideLabel
      autoGrow
      value={text.value}
      onChange={(event) => text.onChange(event.target.value)}
      onBlur={text.onBlur}
    />
  );
});

const ActionsCell = memoByValue(function ActionsCell({
  path,
  at,
  name,
  index,
  total,
  commands,
}: ActionsCellProps) {
  const { t } = commands;

  return (
    <div className="flex h-8 items-center gap-0.5">
      <MoveButtons
        index={index}
        total={total}
        t={t}
        onMove={(to) => moveRow(commands, path, at, to)}
      />
      <IconButton
        icon="trash"
        size={24}
        aria-label={t('field.delete', { name })}
        onKeyDown={noEnterRepeat}
        onClick={(event) => removeRow(commands, path, at, index, event.currentTarget)}
      />
    </div>
  );
});
