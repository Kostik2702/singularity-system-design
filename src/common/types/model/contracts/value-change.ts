import type { ContractPath } from './contract-path';

export interface ContractKeyPlace {
  form: unknown;
  parent: ContractPath;
  key: string;
}

export interface ContractValueChange {
  key: string;
  isRemoval: boolean;
  value: unknown;
}
