import type { SliceEdge } from '../../common/types/features/contracts/slice';
import { CONTRACT_ROLE } from '../../common/constants/features/contract-role';
import { EDGE_END } from '../../common/constants/model/edge-end';

/** Роли концов связи по её типу (FR-11): ключи `role.*` пространства `contracts`. */
const ROLES: Readonly<Record<string, readonly [string, string]>> = {
  http: [CONTRACT_ROLE.initiator, CONTRACT_ROLE.provider],
  grpc: [CONTRACT_ROLE.initiator, CONTRACT_ROLE.provider],
  generic: [CONTRACT_ROLE.initiator, CONTRACT_ROLE.provider],
  websocket: [CONTRACT_ROLE.opens, CONTRACT_ROLE.accepts],
  async: [CONTRACT_ROLE.participant, CONTRACT_ROLE.participant],
  data: [CONTRACT_ROLE.initiator, CONTRACT_ROLE.storage],
};

export function rolesOf(edge: SliceEdge): readonly [string, string] {
  if (edge.queueEnd !== null) {
    return edge.queueEnd === EDGE_END.from
      ? [CONTRACT_ROLE.queue, CONTRACT_ROLE.participant]
      : [CONTRACT_ROLE.participant, CONTRACT_ROLE.queue];
  }

  return Object.hasOwn(ROLES, edge.type) ? ROLES[edge.type]! : ROLES['generic']!;
}
