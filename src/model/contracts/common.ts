import type { ContractFormKey } from '../../common/types/model/contracts/contract';
import { isEdgeTypeKey } from '../registry';

/** The form that matches an edge type. An unknown edge type is `generic`, as in the registry (FR-67). */
export function formOfEdgeType(edgeType: string): ContractFormKey {
  return isEdgeTypeKey(edgeType) ? edgeType : 'generic';
}
