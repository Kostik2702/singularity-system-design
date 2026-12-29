import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type {
  QueueBucket,
  QueueMember,
  QueueCopy,
  QueueMessageGroup,
} from '../../common/types/model/contracts/queue';
import type { SchemaGraph } from '../../common/types/model/contracts/selection';
import { isRawRecord } from '../raw-record';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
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
  sameContent,
  isNamed,
  memberOf,
  queueMembers,
} from './queue-member';

const LAST_BMP_CODE_POINT = 0xffff;

/** Code point order (FR-78); `<` on strings compares UTF-16 units, which differs for characters above U+FFFF. */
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

/** The connections a message is on: two records of one edge are one connection. */
const linkCount = (copies: readonly QueueCopy[]): number =>
  new Set(copies.map((c) => c.edgeId)).size;

/**
 * Groups of the members: one key, equal shared content. Content is compared only inside a key that repeats.
 * A member without a name is a group of one copy: its bucket is its own.
 * The copies of a group are the `copy` objects of the members.
 */
export function groupMembers(
  queueId: string,
  members: readonly QueueMember[],
): QueueMessageGroup[] {
  const byKey = new Map<string, QueueBucket>();

  for (const [i, m] of members.entries()) {
    const k = isNamed(m.name) ? JSON.stringify([m.channel, m.name]) : JSON.stringify(['', i]);
    const bucket = byKey.get(k);

    if (bucket === undefined) {
      byKey.set(k, [m]);
    } else {
      bucket.push(m);
    }
  }

  const groups: QueueMessageGroup[] = [];

  for (const bucket of byKey.values()) {
    const parts = new Map<string, QueueBucket>();

    for (const m of bucket) {
      const c = bucket.length === 1 ? '' : canonical(sharedContent(m.raw));
      const part = parts.get(c);

      if (part === undefined) {
        parts.set(c, [m]);
      } else {
        part.push(m);
      }
    }

    for (const part of parts.values()) {
      const [first] = part;

      groups.push({
        key: { queueId, channel: first.channel, name: first.name },
        copies: part.map((m) => m.copy),
        sample: { edgeId: first.copy.edgeId, contractId: first.copy.contractId },
        conflict: parts.size > 1,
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
 * The messages of one queue as groups (FR-70, FR-71), sorted by name, then channel (code points), then by the
 * first copy. A group is the copies of one key with equal shared content; a key with several contents gives
 * several groups, all marked `conflict`. A message without a name is in no group with others: it stays a group
 * of its own copy (so it is not lost from the slice of its edge), whatever its channel and content.
 */
export function queueMessages(
  schema: SchemaGraph,
  contracts: ContractsFile,
  queueId: string,
): readonly QueueMessageGroup[] {
  return groupMembers(queueId, queueMembers(schema, contracts, queueId));
}

/**
 * The group of the record that `edgeId` and `contractId` name: the first record of the edge with this id, the one
 * the operations read and write. A repeat of the id is another record and never stands for it.
 */
export function groupOfRecord(
  groups: readonly QueueMessageGroup[],
  edgeId: string,
  contractId: string,
): QueueMessageGroup | undefined {
  return groups.find((g) =>
    g.copies.some(
      (c) => c.edgeId === edgeId && c.contractId === contractId && c.index === undefined,
    ),
  );
}

/** The group a copy belongs to, or null when the contract is not a message of a queue. Groups only its own key. */
export function queueGroupOf(
  schema: SchemaGraph,
  contracts: ContractsFile,
  edgeId: string,
  contractId: string,
): QueueMessageGroup | null {
  const edge = schema.edges.find((e) => e.id === edgeId);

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

  const sameKey = members.filter((m) => m.channel === mine.channel && m.name === mine.name);

  return groupOfRecord(groupMembers(queueId, sameKey), edgeId, contractId) ?? null;
}

/** «Сообщение используется на N связях»: the connections of the group of the copy (FR-70); 0 for a contract that is no message of a queue. */
export function usageCount(
  schema: SchemaGraph,
  contracts: ContractsFile,
  edgeId: string,
  contractId: string,
): number {
  const group = queueGroupOf(schema, contracts, edgeId, contractId);

  return group === null ? 0 : linkCount(group.copies);
}

/**
 * FR-61: the Async messages of one edge that share name, channel and direction with another message of
 * the edge (both get the warning «Сообщение повторяется»). It is a warning of the edge, so `warnings(c)` of
 * one contract cannot raise it. A message without a name (blank too) is not counted: it is already «не заполнен».
 * The answer is the places of the records in the list of the edge: an id may repeat on an edge (SSD-820).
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

    const k = JSON.stringify([textOf(raw['name']), textOf(raw['channel']), raw['direction']]);
    const places = byKey.get(k);

    if (places === undefined) {
      byKey.set(k, [index]);
    } else {
      places.push(index);
    }
  }

  return new Set([...byKey.values()].filter((places) => places.length > 1).flat());
}
