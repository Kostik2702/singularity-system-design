import type { QueueGrouping, QueueIndex } from '@/common/types/export/contracts-render';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { QueueMessageGroup } from '@/common/types/model/contracts/queue';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { NODE_TYPE } from '@/common/constants/model/node-type';
import { groupMembers, queueMembers } from '@/model/contracts';
import { readContract } from '@/model/contracts/forms';
import { anchorId } from './text';

/** One group per message, with its anchor and the records that are its copies. */
export function indexQueues(schema: SchemaFile, doc: ContractsFile): QueueIndex {
  const queueIds = schema.nodes
    .filter((node) => node.type === NODE_TYPE.queue)
    .map((node) => node.id);
  const index: QueueIndex = {
    // Keyed by the record itself, not by its id: an id may repeat on one edge.
    members: new Map(),
    samples: new Map(),
    used: new Set(),
    anchors: new Map(),
    byQueue: new Map(),
  };

  for (const queueId of queueIds) {
    // One grouping per queue; group sizes come from it, never from a call per copy.
    const queued = queueMembers(schema, doc, queueId);
    const rawOf = new Map(queued.map((member) => [member.copy, member.raw] as const));
    const groups = groupMembers(queueId, queued);

    index.byQueue.set(queueId, groups);

    const grouping: QueueGrouping = { queueId, rawOf };

    for (const group of groups) {
      indexGroup(index, grouping, group);
    }
  }

  return index;
}

function indexGroup(
  index: QueueIndex,
  { queueId, rawOf }: QueueGrouping,
  group: QueueMessageGroup,
): void {
  const anchor = takeAnchor(index.used, anchorId(queueId, group.sample.contractId));

  index.anchors.set(group, anchor);
  // The first copy that is read: a damaged one must not hide the parts of a whole one.
  const raws = group.copies.map((copy) => rawOf.get(copy));

  index.samples.set(group, raws.find((raw) => readContract(raw).isKnown) ?? raws[0]);

  for (const copy of group.copies) {
    index.members.set(rawOf.get(copy), { queueId, anchor, group, copy });
  }
}

/** A repeated anchor (an id joined through '-', a duplicate contract id) gets -2, -3, ... */
function takeAnchor(used: Set<string>, base: string): string {
  let anchor = base;

  for (let suffix = 2; used.has(anchor); suffix++) {
    anchor = `${base}-${suffix}`;
  }

  used.add(anchor);

  return anchor;
}
