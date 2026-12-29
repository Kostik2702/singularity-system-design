import type { EdgeContractRef } from './contract';

/** The contract that an operation writes to and the first key of its path. */
export interface ContractWriteTarget extends EdgeContractRef {
  topKey: string;
}
