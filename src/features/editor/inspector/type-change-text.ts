import type { TFunction } from 'i18next';
import { NODE_TYPE } from '../../../common/constants/model/node-type';
import type { TypeChange } from '../../../common/types/features/editor/change-type-dialog';
import { getNodeType } from '../../../model/registry';
import { otherEndOf } from './edge-ends';

export function describeTypeChange(t: TFunction, change: TypeChange): string {
  const { edges, pendingType } = change;
  const type = pendingType === null ? '' : getNodeType(pendingType).label;
  const contractTotal = totalContracts(edges);

  if (contractTotal === 0) {
    return t('editor.inspector.changeType.description', { count: edges.length, type });
  }

  const contractsKey = hasOnlyMessages(change) ? 'messageCount' : 'contractCount';

  return t('editor.inspector.changeType.descriptionWithContracts', {
    type,
    edges: t('editor.inspector.changeType.edgeCount', { count: edges.length }),
    contracts: t(`editor.inspector.changeType.${contractsKey}`, { count: contractTotal }),
  });
}

// The index of the schema carries the number per edge: the document of the contracts is not loaded here (NFR-07)
function totalContracts(edges: TypeChange['edges']): number {
  let total = 0;

  for (const edge of edges) {
    total += edge.contractCount ?? 0;
  }

  return total;
}

// Contracts of an edge to a queue are messages (ux.md:90); one other kind among them makes them contracts
function hasOnlyMessages({ schema, node, edges }: TypeChange): boolean {
  return edges.every((edge) => {
    if ((edge.contractCount ?? 0) === 0) {
      return true;
    }

    const otherId = otherEndOf(edge, node.id);

    return schema.nodes.find((other) => other.id === otherId)?.type === NODE_TYPE.queue;
  });
}
