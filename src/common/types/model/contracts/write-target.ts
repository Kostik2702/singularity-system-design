import type { EdgeContractRef } from './contract';

export interface ContractWriteTarget extends EdgeContractRef {
  topKey: string;
}
