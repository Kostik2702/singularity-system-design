import type { ContractPath } from './contract-path';

/** The key that a value is set under: in which form of contract and in what object of it. */
export interface ContractKeyPlace {
  form: unknown;
  parent: ContractPath;
  key: string;
}

/** What setting a value does to the key: it is removed, or `value` is written under it. */
export interface ContractValueChange {
  key: string;
  isRemoval: boolean;
  value: unknown;
}
