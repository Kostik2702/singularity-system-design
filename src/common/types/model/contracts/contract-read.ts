import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACT_READ_ERROR } from '@/common/constants/model/contracts/contract-read-error';
import type { Contract } from './contract';

export type ContractRead = KnownContractRead | UnknownContractRead;

export interface KnownContractRead {
  isKnown: true;
  contract: Contract;
}

export interface UnknownContractRead {
  isKnown: false;
  raw: unknown;
  reason: ValueOf<typeof CONTRACT_READ_ERROR>;
}

export interface UncheckedContract {
  id?: unknown;
  form?: unknown;
}
