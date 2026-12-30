import type { ReactNode } from 'react';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';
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
  missing: readonly string[];
}

export interface EditorHostProps extends ContractEditorProps {
  data: ContractEditData;
  commandsFor: (edgeId: string, contractId: string) => ContractEditCommands;
  t: Translate;
}

export interface AsyncAddressProps {
  isQueued: boolean;
}
