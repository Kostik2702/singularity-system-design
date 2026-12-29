import type {
  ContractPath,
  ContractPartAddress,
} from '../../../common/types/model/contracts/contract-path';
import { partStep } from '../../../model/contracts';

export function cellPath(path: ContractPath, at: ContractPartAddress, key: string): ContractPath {
  return [...path, partStep(at), key];
}
