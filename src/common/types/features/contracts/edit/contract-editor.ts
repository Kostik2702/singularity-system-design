import type { ReactNode } from 'react';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import type {
  MissingContractPart,
  MissingPartsByForm,
} from '@/common/types/model/contracts/contract-form';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { ContractEditCommands, ContractEditData } from './edit-context';

export interface ContractEditorSlots {
  common: ReactNode;
}

export interface ContractEditorSectionProps {
  title: string;
  children: ReactNode;
}

export interface ContractEditorProps {
  form: ContractFormKey;
  missing: readonly MissingContractPart[];
}

/** Every part a form can report has its label. */
export type MissingPartLabels = {
  readonly [Form in ContractFormKey]: Readonly<Record<MissingPartsByForm[Form], string>>;
};

/** The labels as they are read: the form and the part arrive as two unions. */
export type MissingPartLookup = Readonly<
  Record<ContractFormKey, Readonly<Partial<Record<MissingContractPart, string>>>>
>;

export interface EditorHostProps extends ContractEditorProps {
  data: ContractEditData;
  commandsFor: (edgeId: string, contractId: string) => ContractEditCommands;
  t: Translate;
}

export interface AsyncAddressProps {
  isQueued: boolean;
}
