import type { SliceEdge } from '../../common/types/features/contracts/slice';

/** Роли концов связи по её типу (FR-11): ключи `role.*` пространства `contracts`. */
const ROLES: Readonly<Record<string, readonly [string, string]>> = {
  http: ['initiator', 'provider'],
  grpc: ['initiator', 'provider'],
  generic: ['initiator', 'provider'],
  websocket: ['opens', 'accepts'],
  async: ['participant', 'participant'],
  data: ['initiator', 'storage'],
};

export function rolesOf(edge: SliceEdge): readonly [string, string] {
  if (edge.queueEnd !== null) {
    return edge.queueEnd === 'from' ? ['queue', 'participant'] : ['participant', 'queue'];
  }

  return Object.hasOwn(ROLES, edge.type) ? ROLES[edge.type]! : ROLES['generic']!;
}
