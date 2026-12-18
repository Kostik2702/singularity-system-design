import type { ContractsFile } from './file';
import {
  compareCodePoints,
  isNamed,
  queueMembers,
  sameContent,
  type QueueCopy,
  type QueueKey,
  type QueueMember,
} from './queue';
import type { ContractSelection, SchemaGraph } from './selection';

export interface ChainItem {
  key: QueueKey;
  publisher: QueueCopy;
  reader: QueueCopy;
}

/**
 * The messages of a chain (FR-77): those that one of the two edges publishes and the other one reads, matched
 * by channel and name. Messages without a name are not matched (they belong to no group). Messages present on one edge only, published by both or read by both, and the messages
 * of other edges of the queue are left out. A participant may publish and read through one edge, so one key
 * can give two items, one per direction. Sorted by name, then channel (code points), then by the publishing edge
 * (FR-78). `conflicts` counts the items whose two copies differ in shared content (FR-81, FR-71).
 */
export function chainMessages(
  schema: SchemaGraph,
  contracts: ContractsFile,
  chain: Extract<ContractSelection, { kind: 'chain' }>,
): { items: readonly ChainItem[]; conflicts: number } {
  const [firstId, secondId] = chain.edges;
  const members = queueMembers(schema, contracts, chain.queueId).filter(
    (m) => (m.copy.edgeId === firstId || m.copy.edgeId === secondId) && isNamed(m.name),
  );
  // The first copy of an edge, a role and a key stands for it: a repeat is FR-61, not a second item.
  const slot = new Map<string, QueueMember>();
  for (const m of members) {
    const k = JSON.stringify([m.copy.edgeId, m.copy.role, m.channel, m.name]);
    if (!slot.has(k)) slot.set(k, m);
  }
  const found: { item: ChainItem; name: string; channel: string; publisherOnFirst: boolean }[] = [];
  let conflicts = 0;
  for (const pub of slot.values()) {
    if (pub.copy.role !== 'publishes') continue;
    const otherEdge = pub.copy.edgeId === firstId ? secondId : firstId;
    const reader = slot.get(JSON.stringify([otherEdge, 'reads', pub.channel, pub.name]));
    if (reader === undefined || pub.copy.edgeId === otherEdge) continue;
    if (!sameContent(pub.raw, reader.raw)) conflicts += 1;
    found.push({
      item: {
        key: { queueId: chain.queueId, channel: pub.channel, name: pub.name },
        publisher: pub.copy,
        reader: reader.copy,
      },
      name: pub.name,
      channel: pub.channel,
      publisherOnFirst: pub.copy.edgeId === firstId,
    });
  }
  found.sort(
    (a, b) =>
      compareCodePoints(a.name, b.name) ||
      compareCodePoints(a.channel, b.channel) ||
      Number(b.publisherOnFirst) - Number(a.publisherOnFirst),
  );
  return { items: found.map((f) => f.item), conflicts };
}
