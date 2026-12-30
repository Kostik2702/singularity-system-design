import type { ChainMessages, SortableChainItem } from '@/common/types/model/contracts/chain';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { QueueMember } from '@/common/types/model/contracts/queue';
import type { SchemaGraph, ChainContractSelection } from '@/common/types/model/contracts/selection';
import { QUEUE_ROLE } from '@/common/constants/model/contracts/queue-role';
import { compareCodePoints, isNamed, queueMembers, hasSameContent } from './queue';

/**
 * Messages one of the two edges publishes and the other reads, matched by channel and name. `conflicts` counts
 * keys with different content in any roles, so it may count more than items. See docs/code/model.md.
 */
export function chainMessages(
  schema: SchemaGraph,
  contracts: ContractsFile,
  chain: ChainContractSelection,
): ChainMessages {
  const [firstId, secondId] = chain.edges;
  const members = queueMembers(schema, contracts, chain.queueId).filter(
    (member) =>
      (member.copy.edgeId === firstId || member.copy.edgeId === secondId) && isNamed(member.name),
  );
  // The first copy of an edge, a role and a key stands for it: a repeat is a warning of the edge, not an item.
  const slot = new Map<string, QueueMember>();

  for (const member of members) {
    const key = JSON.stringify([member.copy.edgeId, member.copy.role, member.channel, member.name]);

    if (!slot.has(key)) {
      slot.set(key, member);
    }
  }

  const found: SortableChainItem[] = [];

  for (const publisher of slot.values()) {
    if (publisher.copy.role !== QUEUE_ROLE.publishes) {
      continue;
    }

    const otherEdge = publisher.copy.edgeId === firstId ? secondId : firstId;
    const reader = slot.get(
      JSON.stringify([otherEdge, QUEUE_ROLE.reads, publisher.channel, publisher.name]),
    );

    if (reader === undefined || publisher.copy.edgeId === otherEdge) {
      continue;
    }

    found.push({
      item: {
        key: { queueId: chain.queueId, channel: publisher.channel, name: publisher.name },
        publisher: publisher.copy,
        reader: reader.copy,
      },
      name: publisher.name,
      channel: publisher.channel,
      isPublisherOnFirst: publisher.copy.edgeId === firstId,
    });
  }

  found.sort(
    (left, right) =>
      compareCodePoints(left.name, right.name) ||
      compareCodePoints(left.channel, right.channel) ||
      Number(right.isPublisherOnFirst) - Number(left.isPublisherOnFirst),
  );

  return {
    items: found.map((sortable) => sortable.item),
    conflicts: countConflicts(slot.values(), firstId),
  };
}

/** One per role. */
function countConflicts(members: Iterable<QueueMember>, firstId: string): number {
  // Nested maps: a joined string could not tell channel `a` + name `b:c` from channel `a:b` + name `c`.
  const byChannel = new Map<string, Map<string, [QueueMember[], QueueMember[]]>>();

  for (const member of members) {
    const byName =
      byChannel.get(member.channel) ?? new Map<string, [QueueMember[], QueueMember[]]>();

    byChannel.set(member.channel, byName);
    const sides = byName.get(member.name) ?? [[], []];

    byName.set(member.name, sides);
    sides[member.copy.edgeId === firstId ? 0 : 1].push(member);
  }

  let conflicts = 0;

  for (const byName of byChannel.values()) {
    for (const [first, second] of byName.values()) {
      // Two roles of one edge are not compared with each other. With one edge twice `second` stays empty.
      const hasDifference = first.some((left) =>
        second.some((right) => !hasSameContent(left.raw, right.raw)),
      );

      if (hasDifference) {
        conflicts += 1;
      }
    }
  }

  return conflicts;
}
