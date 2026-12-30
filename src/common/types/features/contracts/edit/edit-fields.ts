import type { ReactNode } from 'react';
import type { ContractWarning } from '@/common/types/model/contracts/contract-form';
import type {
  ContractPath,
  ContractPartAddress,
} from '@/common/types/model/contracts/contract-path';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { DataTableRow } from '@/common/types/ui/components/data-table';
import type { InputProps } from '@/common/types/ui/components/input';
import type { NewContractPart } from '@/common/types/editor/contract-commands';
import type { ListPosition } from '@/common/types/features/contracts/contracts-screen';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { ContractEditCommandsContext } from './edit-context';

export interface TextDraft {
  draft: string;
  value: string;
  isDeferred: boolean;
  commit: (text: string) => void;
}

export interface FieldViewProps {
  path: ContractPath;
  label: string;
  value: string;
  isFirst: boolean;
  warnings: readonly ContractWarning[];
  commands: ContractEditCommandsContext;
}

export type SelectOptions = readonly ContractFormOption[];

export interface ContractFormOption {
  value: string;
  label: string;
}

export interface FieldRowData {
  at: ContractPartAddress;
  key: string;
  name: string;
  type: string;
  required: boolean;
  description: string;
}

/** Each cell is memoized, so typing in one row does not redraw the others. */
export interface FieldCellProps {
  path: ContractPath;
  at: ContractPartAddress;
  commands: ContractEditCommandsContext;
}

export interface WarningNoticesProps {
  warnings: readonly ContractWarning[];
  t: Translate;
}

export interface DraftInputProps extends Omit<InputProps, 'value' | 'onChange' | 'onBlur'> {
  value: string;
  isDeferred: boolean;
  onCommit: (text: string) => void;
}

export interface TextFieldViewProps extends FieldViewProps {
  isMonospace: boolean | undefined;
  isLabelHidden: boolean | undefined;
  isNumeric: boolean | undefined;
  isDeferred: boolean;
  placeholder: string | undefined;
}

export interface TextFieldProps {
  path: ContractPath;
  label: string;
  isMonospace?: boolean;
  isLabelHidden?: boolean;
  isNumeric?: boolean;
  /** A sample in an empty field; it never becomes the value. */
  placeholder?: string;
}

export interface AreaFieldViewProps extends FieldViewProps {
  isMonospace: boolean | undefined;
  rows: number | undefined;
  isDeferred: boolean;
}

export interface AreaFieldProps {
  path: ContractPath;
  label: string;
  isMonospace?: boolean;
  rows?: number;
}

export interface PickFieldViewProps extends FieldViewProps {
  options: SelectOptions;
  isLabelHidden: boolean | undefined;
}

export interface PickFieldProps {
  path: ContractPath;
  label: string;
  options: SelectOptions;
  isLabelHidden?: boolean;
}

export interface SegmentedFieldViewProps extends Omit<FieldViewProps, 'warnings'> {
  options: SelectOptions;
}

export interface SegmentedFieldProps {
  path: ContractPath;
  label: string;
  options: SelectOptions;
}

export interface MoveButtonsProps extends ListPosition {
  t: Translate;
  onMove: (to: number) => void;
}

export interface NameCellProps extends FieldCellProps, Pick<FieldRowData, 'name'> {
  isDeferred: boolean;
  warnings: readonly ContractWarning[];
}

export type TypeCellProps = FieldCellProps & Pick<FieldRowData, 'type'>;

export type RequiredCellProps = FieldCellProps & Pick<FieldRowData, 'required'>;

export interface DescriptionCellProps extends FieldCellProps, Pick<FieldRowData, 'description'> {
  isDeferred: boolean;
}

export interface ActionsCellProps
  extends FieldCellProps, ListPosition, Pick<FieldRowData, 'name'> {}

export interface FieldBlockViewProps extends Pick<
  FieldViewProps,
  'path' | 'label' | 'warnings' | 'commands'
> {
  fields: readonly FieldRowData[];
  isDeferred: boolean;
}

export interface FieldRowCache {
  inputs: unknown[];
  cells: DataTableRow['cells'];
}

export type FieldRowsInput = Pick<
  FieldBlockViewProps,
  'path' | 'fields' | 'isDeferred' | 'warnings' | 'commands'
>;

export interface FieldCellsInput extends Pick<FieldCellProps, 'path' | 'commands'> {
  field: FieldRowData;
  index: number;
  total: number;
  isDeferred: boolean;
  nameWarnings: readonly ContractWarning[];
}

export interface PartCardsProps {
  path: ContractPath;
  titleKey: string;
  deleteKey: string;
  addKey: string;
  make: (existing: readonly RawRecord[]) => NewContractPart & RawRecord;
  children: (at: (key: string) => ContractPath) => ReactNode;
}

export interface ContractPartLocation {
  path: ContractPath;
  at: ContractPartAddress;
}

/** The place counts the rows on screen: the focus goes to the neighbour of the removed one. */
export interface RemovedPartLocation extends ContractPartLocation {
  place: number;
}

/** With no rows there is no table. */
export interface FieldTableProps {
  label: string;
  rows: DataTableRow[];
  t: Translate;
}
