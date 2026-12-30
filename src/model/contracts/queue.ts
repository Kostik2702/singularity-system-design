import type { EdgeContractRef } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type {
  QueueBucket,
  QueueMember,
  QueueCopy,
  QueueMessageGroup,
} from '@/common/types/model/contracts/queue';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { isRawRecord } from '@/model/raw-record';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { contractsOf } from './file';
import {
  canonical,
  isNamed,
  queueEndOf,
  queueMembers,
  queueNodeOf,
  sharedContent,
  textOf,
} from './queue-member';

export {
  queueEndOf,
  queueRole,
  directionFor,
  QUEUE_OWN_KEYS,
  isOwnKey,
  sharedContent,
  hasSameContent,
  isNamed,
  memberOf,
  queueMembers,
} from './queue-member';

const LAST_BMP_CODE_POINT = 0xffff;

/** `<` on strings compares UTF-16 units, which differs for characters above U+FFFF. */
export function compareCodePoints(left: string, right: string): number {
  const shorter = Math.min(left.length, right.length);
  let i = 0;

  while (i < shorter) {
    const x = left.codePointAt(i);
    const y = right.codePointAt(i);

    if (x === undefined || y === undefined) {
      break;
    }

    if (x !== y) {
      return x < y ? -1 : 1;
    }

    i += x > LAST_BMP_CODE_POINT ? 2 : 1;
  }

  return Math.sign(left.length - right.length);
}

/** Two records of one edge are one connection. */
function linkCount(copies: readonly QueueCopy[]): number {
  return new Set(copies.map((copy) => copy.edgeId)).size;
}

/** Content is compared only inside a repeated key. A member without a name is a group of one copy. */
export function groupMembers(
  queueId: string,
  members: readonly QueueMember[],
): QueueMessageGroup[] {
  const byKey = new Map<string, QueueBucket>();

  for (const [i, member] of members.entries()) {
    const key = isNamed(member.name)
      ? JSON.stringify([member.channel, member.name])
      : JSON.stringify(['', i]);
    const bucket = byKey.get(key);

    if (bucket === undefined) {
      byKey.set(key, [member]);
    } else {
      bucket.push(member);
    }
  }

  const groups: QueueMessageGroup[] = [];

  for (const bucket of byKey.values()) {
    const parts = new Map<string, QueueBucket>();

    for (const member of bucket) {
      const content = bucket.length === 1 ? '' : canonical(sharedContent(member.raw));
      const part = parts.get(content);

      if (part === undefined) {
        parts.set(content, [member]);
      } else {
        part.push(member);
      }
    }

    for (const part of parts.values()) {
      const [first] = part;

      groups.push({
        key: { queueId, channel: first.channel, name: first.name },
        copies: part.map((member) => member.copy),
        sample: { edgeId: first.copy.edgeId, contractId: first.copy.contractId },
        hasConflict: parts.size > 1,
      });
    }
  }

  // the sort is stable, and the groups of one name and channel are made in the order of their first copies
  return groups.sort(
    (left, right) =>
      compareCodePoints(left.key.name, right.key.name) ||
      compareCodePoints(left.key.channel, right.key.channel),
  );
}

/**
 * A key with several contents gives several groups, all marked `hasConflict`. A message without a name keeps a
 * group of its own, so it is not lost from the slice of its edge.
 */
export function queueMessages(
  schema: SchemaGraph,
  contracts: ContractsFile,
  queueId: string,
): readonly QueueMessageGroup[] {
  return groupMembers(queueId, queueMembers(schema, contracts, queueId));
}

/** The first record of the edge with this id, the one the operations read and write, never a repeat. */
export function groupOfRecord(
  groups: readonly QueueMessageGroup[],
  edgeId: string,
  contractId: string,
): QueueMessageGroup | undefined {
  return groups.find((group) =>
    group.copies.some(
      (copy) =>
        copy.edgeId === edgeId && copy.contractId === contractId && copy.index === undefined,
    ),
  );
}

/** Null when the contract is not a message of a queue. */
export function queueGroupOf(
  schema: SchemaGraph,
  contracts: ContractsFile,
  ref: EdgeContractRef,
): QueueMessageGroup | null {
  const { edgeId, contractId } = ref;
  const edge = schema.edges.find((candidate) => candidate.id === edgeId);

  if (edge === undefined) {
    return null;
  }

  const queueEnd = queueEndOf(schema, edge);

  if (queueEnd === null) {
    return null;
  }

  const queueId = queueNodeOf(edge, queueEnd);
  const members = queueMembers(schema, contracts, queueId);
  const mine = members.find(
    ({ copy }) =>
      copy.edgeId === edgeId && copy.contractId === contractId && copy.index === undefined,
  );

  if (mine === undefined) {
    return null;
  }

  const sameKey = members.filter(
    (member) => member.channel === mine.channel && member.name === mine.name,
  );

  return groupOfRecord(groupMembers(queueId, sameKey), edgeId, contractId) ?? null;
}

/** 0 for a contract that is no message of a queue. */
export function usageCount(
  schema: SchemaGraph,
  contracts: ContractsFile,
  ref: EdgeContractRef,
): number {
  const group = queueGroupOf(schema, contracts, ref);

  return group === null ? 0 : linkCount(group.copies);
}

/**
 * A warning of the edge, so one contract cannot raise it. Unnamed messages are already "not filled in". The
 * answer is places in the edge's list, as an id may repeat on an edge.
 */
export function duplicateMessageIds(contracts: ContractsFile, edgeId: string): ReadonlySet<number> {
  const byKey = new Map<string, number[]>();

  for (const [index, raw] of contractsOf(contracts, edgeId).entries()) {
    if (!isRawRecord(raw) || raw['form'] !== EDGE_TYPE.async) {
      continue;
    }

    const id = raw['id'];

    if (typeof id !== 'string' || id === '' || !isNamed(textOf(raw['name']))) {
      continue;
    }

    const key = JSON.stringify([textOf(raw['name']), textOf(raw['channel']), raw['direction']]);
    const places = byKey.get(key);

    if (places === undefined) {
      byKey.set(key, [index]);
    } else {
      places.push(index);
    }
  }

  return new Set([...byKey.values()].filter((places) => places.length > 1).flat());
}
