import type { Contract } from './contract';

export type ContractRead = KnownContractRead | UnknownContractRead;

export interface KnownContractRead {
  known: true;
  contract: Contract;
}

export interface UnknownContractRead {
  known: false;
  raw: unknown;
  reason: 'unknown_form' | 'invalid' | 'duplicate_id';
}

/** The keys a record is told by before the schema of its form has checked it. */
export interface UncheckedContract {
  id?: unknown;
  form?: unknown;
}
