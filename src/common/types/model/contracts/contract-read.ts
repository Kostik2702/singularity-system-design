import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACT_READ_ERROR } from '@/common/constants/model/contract-read-error';
import type { Contract } from './contract';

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
