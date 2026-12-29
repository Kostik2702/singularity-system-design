import type { ContractWarning } from '../../model/contracts/contract-form';
import type { ContractPath, ContractPartAddress } from '../../model/contracts/contract-path';
import type { ContractEditCommandsContext } from './edit-context';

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

export type SelectOptions = readonly { value: string; label: string }[];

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
