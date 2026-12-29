import type { ChainMessages, SortableChainItem } from '../../common/types/model/contracts/chain';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { QueueMember } from '../../common/types/model/contracts/queue';
import type {
  SchemaGraph,
  ChainContractSelection,
} from '../../common/types/model/contracts/selection';
import { QUEUE_ROLE } from '../../common/constants/model/queue-role';
import { compareCodePoints, isNamed, queueMembers, sameContent } from './queue';

/**
 * The messages of a chain (FR-77): those that one of the two edges publishes and the other one reads, matched
 * by channel and name. Messages without a name are not matched (they belong to no group). Messages present on one edge only, published by both or read by both, and the messages
 * of other edges of the queue are left out. A participant may publish and read through one edge, so one key
 * can give two items, one per direction. Sorted by name, then channel (code points), then by the publishing edge
 * (FR-78). `conflicts` counts the distinct keys that both edges have, in any roles, with different shared content
 * (FR-81, FR-71), so it may count messages that are not items.
 */
export function chainMessages(
  schema: SchemaGraph,
  contracts: ContractsFile,
  chain: ChainContractSelection,
): ChainMessages {
  const [firstId, secondId] = chain.edges;
  const members = queueMembers(schema, contracts, chain.queueId).filter(
    (m) => (m.copy.edgeId === firstId || m.copy.edgeId === secondId) && isNamed(m.name),
  );
  // The first copy of an edge, a role and a key stands for it: a repeat is FR-61, not a second item.
  const slot = new Map<string, QueueMember>();

  for (const m of members) {
    const k = JSON.stringify([m.copy.edgeId, m.copy.role, m.channel, m.name]);

    if (!slot.has(k)) {
      slot.set(k, m);
    }
  }

  const found: SortableChainItem[] = [];

  for (const pub of slot.values()) {
    if (pub.copy.role !== QUEUE_ROLE.publishes) {
      continue;
    }

    const otherEdge = pub.copy.edgeId === firstId ? secondId : firstId;
    const reader = slot.get(JSON.stringify([otherEdge, QUEUE_ROLE.reads, pub.channel, pub.name]));

    if (reader === undefined || pub.copy.edgeId === otherEdge) {
      continue;
    }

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

  return { items: found.map((f) => f.item), conflicts: countConflicts(slot.values(), firstId) };
}

/** The keys that have a copy on each of the two edges differing from one on the other edge (one per role). */
function countConflicts(members: Iterable<QueueMember>, firstId: string): number {
  // Nested maps: a joined string could not tell channel `a` + name `b:c` from channel `a:b` + name `c`.
  const byChannel = new Map<string, Map<string, [QueueMember[], QueueMember[]]>>();

  for (const m of members) {
    const byName = byChannel.get(m.channel) ?? new Map<string, [QueueMember[], QueueMember[]]>();

    byChannel.set(m.channel, byName);
    const sides = byName.get(m.name) ?? [[], []];

    byName.set(m.name, sides);
    sides[m.copy.edgeId === firstId ? 0 : 1].push(m);
  }

  let conflicts = 0;

  for (const byName of byChannel.values()) {
    for (const [first, second] of byName.values()) {
      // Two roles of one edge are not compared with each other. With one edge twice `second` stays empty.
      const differs = first.some((a) => second.some((b) => !sameContent(a.raw, b.raw)));

      if (differs) {
        conflicts += 1;
      }
    }
  }

  return conflicts;
}
