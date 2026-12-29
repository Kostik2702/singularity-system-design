import type { Contract } from './contract';
import type { ValueOf } from '../../shared/value-of';
import type { CONTRACT_READ_ERROR } from '../../../constants/model/contract-read-error';

export type ContractRead = KnownContractRead | UnknownContractRead;

export interface KnownContractRead {
  known: true;
  contract: Contract;
}

export interface UnknownContractRead {
  known: false;
  raw: unknown;
  reason: ValueOf<typeof CONTRACT_READ_ERROR>;
}

/** The keys a record is told by before the schema of its form has checked it. */
export interface UncheckedContract {
  id?: unknown;
  form?: unknown;
}
