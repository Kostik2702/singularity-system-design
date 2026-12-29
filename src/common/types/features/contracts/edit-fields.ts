import type { ReactNode } from 'react';
import type { ContractWarning } from '@/common/types/model/contracts/contract-form';
import type {
  ContractPath,
  ContractPartAddress,
} from '@/common/types/model/contracts/contract-path';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { DataTableRow } from '@/common/types/ui/data-table';
import type { InputProps } from '@/common/types/ui/input';
import type { NewContractPart } from '@/common/types/editor/contract-commands';
import type { ListPosition } from './contracts-screen';
import type { ContractEditCommandsContext } from './edit-context';
import type { Translate } from './translate';

export interface TextDraft {
  draft: string;
  value: string;
  deferred: boolean;
  commit: (text: string) => void;
}

export interface FieldViewProps {
  path: ContractPath;
  label: string;
  value: string;
  first: boolean;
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

/** Ячейки строки блока полей: каждая под `memo`, так что набор в одной строке не трогает остальные (NFR-06). */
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
  deferred: boolean;
  onCommit: (text: string) => void;
}

export interface TextFieldViewProps extends FieldViewProps {
  mono: boolean | undefined;
  hideLabel: boolean | undefined;
  numeric: boolean | undefined;
  deferred: boolean;
  placeholder: string | undefined;
}

export interface TextFieldProps {
  path: ContractPath;
  label: string;
  mono?: boolean;
  hideLabel?: boolean;
  numeric?: boolean;
  /** Образец в пустом поле; значением не становится. */
  placeholder?: string;
}

export interface AreaFieldViewProps extends FieldViewProps {
  mono: boolean | undefined;
  rows: number | undefined;
  deferred: boolean;
}

export interface AreaFieldProps {
  path: ContractPath;
  label: string;
  mono?: boolean;
  rows?: number;
}

export interface PickFieldViewProps extends FieldViewProps {
  options: SelectOptions;
  hideLabel: boolean | undefined;
}

export interface PickFieldProps {
  path: ContractPath;
  label: string;
  options: SelectOptions;
  hideLabel?: boolean;
}

export interface SegFieldViewProps extends Omit<FieldViewProps, 'warnings'> {
  options: SelectOptions;
}

export interface SegFieldProps {
  path: ContractPath;
  label: string;
  options: SelectOptions;
}

export interface MoveButtonsProps extends ListPosition {
  t: Translate;
  onMove: (to: number) => void;
}

export interface NameCellProps extends FieldCellProps, Pick<FieldRowData, 'name'> {
  deferred: boolean;
  warnings: readonly ContractWarning[];
}

export type TypeCellProps = FieldCellProps & Pick<FieldRowData, 'type'>;

export type RequiredCellProps = FieldCellProps & Pick<FieldRowData, 'required'>;

export interface DescriptionCellProps extends FieldCellProps, Pick<FieldRowData, 'description'> {
  deferred: boolean;
}

export interface ActionsCellProps
  extends FieldCellProps, ListPosition, Pick<FieldRowData, 'name'> {}

export interface FieldBlockViewProps extends Pick<
  FieldViewProps,
  'path' | 'label' | 'warnings' | 'commands'
> {
  fields: readonly FieldRowData[];
  deferred: boolean;
}

/** Ячейки строки блока полей и входы, из которых они построены. */
export interface FieldRowCache {
  inputs: unknown[];
  cells: DataTableRow['cells'];
}

/** Строки блока полей: данные частей и то, что получает каждая ячейка. */
export type FieldRowsInput = Pick<
  FieldBlockViewProps,
  'path' | 'fields' | 'deferred' | 'warnings' | 'commands'
>;

/** Ячейки одной строки блока полей. */
export interface FieldCellsInput extends Pick<FieldCellProps, 'path' | 'commands'> {
  field: FieldRowData;
  index: number;
  total: number;
  deferred: boolean;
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

/** A part of a list in a contract: the path of the list and the address of the part in it. */
export interface ContractPartLocation {
  path: ContractPath;
  at: ContractPartAddress;
}

/** The place counts the rows on screen: the focus goes to the neighbour of the removed one. */
export interface RemovedPartLocation extends ContractPartLocation {
  place: number;
}

/** The table of a field block; with no rows there is no table. */
export interface FieldTableProps {
  label: string;
  rows: DataTableRow[];
  t: Translate;
}
