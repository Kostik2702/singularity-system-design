import type { SchemaEdge } from '../schema/format';
import { contractsOf, type ContractsFile } from './file';
import type { SchemaGraph } from './selection';
import type { EdgeEndKey, MessageDirection } from './types';

export type QueueRole = 'publishes' | 'reads';

/**
 * Which end of the edge is the queue: exactly one end must be a node of type Queue (FR-62, FR-68).
 * The edge type does not matter: a message stays a member after the edge becomes HTTP (А-03).
 */
export function queueEndOf(schema: SchemaGraph, edge: SchemaEdge): EdgeEndKey | null {
  return endOf((id) => schema.nodes.some((n) => n.id === id && n.type === 'queue'), edge);
}

function endOf(isQueue: (id: string) => boolean, edge: SchemaEdge): EdgeEndKey | null {
  const from = isQueue(edge.from.node);
  const to = isQueue(edge.to.node);

  if (from === to) {
    return null;
  }

  return from ? 'from' : 'to';
}

/** The message goes to the queue end: it publishes; away from it: it reads (FR-68). */
export function queueRole(direction: MessageDirection, queueEnd: EdgeEndKey): QueueRole {
  const towardQueue = (direction === 'forward') === (queueEnd === 'to');

  return towardQueue ? 'publishes' : 'reads';
}

export function directionFor(role: QueueRole, queueEnd: EdgeEndKey): MessageDirection {
  const forward = (role === 'publishes') === (queueEnd === 'to');

  return forward ? 'forward' : 'backward';
}

export interface QueueKey {
  queueId: string;
  channel: string;
  name: string;
}

/** Ключи сообщения, не входящие в общее содержимое (FR-70). */
export const QUEUE_OWN_KEYS = [
  'id',
  'form',
  'direction',
  'responsibility',
  'channel',
  'name',
] as const;

export interface QueueCopy {
  edgeId: string;
  contractId: string;
  participantId: string;
  role: QueueRole;
  /**
   * The place of the record in the list of its edge, only for a repeat: a record whose id an earlier record of the
   * edge already has. Its id names the earlier one, so this copy is found by the place.
   */
  index?: number;
}

export interface QueueMessageGroup {
  key: QueueKey;
  copies: readonly QueueCopy[];
  /** Копия-представитель: общее содержимое берётся из неё. */
  sample: { edgeId: string; contractId: string };
  /** Есть группа с тем же ключом и другим содержимым (FR-71). */
  conflict: boolean;
}

type Raw = Record<string, unknown>;

export const isRecord = (v: unknown): v is Raw =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const OWN: ReadonlySet<string> = new Set(QUEUE_OWN_KEYS);

export const isOwnKey = (key: string): boolean => OWN.has(key);

/** Code point order (FR-78); `<` on strings compares UTF-16 units, which differs for characters above U+FFFF. */
export function compareCodePoints(a: string, b: string): number {
  let i = 0;
  let j = 0;

  while (i < a.length && j < b.length) {
    const x = a.codePointAt(i)!;
    const y = b.codePointAt(j)!;

    if (x !== y) {
      return x < y ? -1 : 1;
    }

    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }

  return Math.sign(a.length - i - (b.length - j));
}

/**
 * A text that does not depend on the order of the keys of objects; the order of arrays counts. The key `id` of
 * an item of an array (the id of a part) is left out: it names a part inside one copy and says nothing about the
 * data (SSD-526, owner decision). Everything else is compared as data: `required: false` is not a missing key,
 * an empty list is not a missing block, a text is exact.
 */
function canonical(value: unknown, inArray = false): string {
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonical(v, true)).join(',')}]`;
  }

  if (isRecord(value)) {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined && !(inArray && k === 'id'))
      .sort();

    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }

  return JSON.stringify(value) ?? 'undefined';
}

/**
 * The shared content of a message: every key but the own ones (FR-70). The copies of one group have equal content
 * apart from the ids of the parts, so the i-th part of one copy is the i-th part of every other.
 */
export function sharedContent(raw: Raw): Raw {
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !OWN.has(k)));
}

export const sameContent = (a: Raw, b: Raw): boolean =>
  canonical(sharedContent(a)) === canonical(sharedContent(b));

export interface QueueMember {
  edge: SchemaEdge;
  queueEnd: EdgeEndKey;
  raw: Raw;
  copy: QueueCopy;
  channel: string;
  name: string;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * A message of a queue is shared by its name. Without one (empty, blank or absent) it is a message of the queue
 * (it shows in the slice of its edge, FR-69) but belongs to no group: it is edited on its own.
 */
export const isNamed = (name: string): boolean => name.trim() !== '';

/** A raw contract that could be a message of a queue: `async` form, an id, a known direction. */
export function memberOf(
  edge: SchemaEdge,
  queueEnd: EdgeEndKey | null,
  raw: unknown,
): QueueMember | null {
  if (queueEnd === null || !isRecord(raw) || raw['form'] !== 'async') {
    return null;
  }

  const direction = raw['direction'];
  const id = raw['id'];

  if (typeof id !== 'string' || id === '') {
    return null;
  }

  if (direction !== 'forward' && direction !== 'backward') {
    return null;
  }

  const other = queueEnd === 'from' ? edge.to.node : edge.from.node;

  return {
    edge,
    queueEnd,
    raw,
    copy: {
      edgeId: edge.id,
      contractId: id,
      participantId: other,
      role: queueRole(direction, queueEnd),
    },
    channel: text(raw['channel']),
    name: text(raw['name']),
  };
}

/** The messages on the edges of one queue, in the order of the edges of the schema, then of the contracts. */
export function queueMembers(
  schema: SchemaGraph,
  contracts: ContractsFile,
  queueId: string,
): QueueMember[] {
  const queues = new Set(schema.nodes.filter((n) => n.type === 'queue').map((n) => n.id));
  const out: QueueMember[] = [];

  for (const edge of schema.edges) {
    if (edge.from.node !== queueId && edge.to.node !== queueId) {
      continue;
    }

    const queueEnd = endOf((id) => queues.has(id), edge);

    if (queueEnd === null) {
      continue;
    }

    if ((queueEnd === 'from' ? edge.from.node : edge.to.node) !== queueId) {
      continue;
    }

    const taken = new Set<unknown>();

    for (const [index, raw] of contractsOf(contracts, edge.id).entries()) {
      const member = memberOf(edge, queueEnd, raw);

      if (member !== null) {
        if (taken.has(member.copy.contractId)) {
          member.copy.index = index;
        }

        out.push(member);
      }

      if (isRecord(raw)) {
        taken.add(raw['id']);
      }
    }
  }

  return out;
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
  const byKey = new Map<string, QueueMember[]>();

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
    const parts = new Map<string, QueueMember[]>();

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
      const first = part[0]!;

      groups.push({
        key: { queueId, channel: first.channel, name: first.name },
        copies: part.map((m) => m.copy),
        sample: { edgeId: first.copy.edgeId, contractId: first.copy.contractId },
        conflict: parts.size > 1,
      });
    }
  }

  const order = new Map(members.map((m, i) => [m.copy, i]));
  const at = (g: QueueMessageGroup): number => order.get(g.copies[0]!)!;

  return groups.sort(
    (a, b) =>
      compareCodePoints(a.key.name, b.key.name) ||
      compareCodePoints(a.key.channel, b.key.channel) ||
      at(a) - at(b),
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

  const queueId = queueEnd === 'from' ? edge.from.node : edge.to.node;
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
    if (!isRecord(raw) || raw['form'] !== 'async') {
      continue;
    }

    const id = raw['id'];

    if (typeof id !== 'string' || id === '' || !isNamed(text(raw['name']))) {
      continue;
    }

    const k = JSON.stringify([text(raw['name']), text(raw['channel']), raw['direction']]);
    const places = byKey.get(k);

    if (places === undefined) {
      byKey.set(k, [index]);
    } else {
      places.push(index);
    }
  }

  return new Set([...byKey.values()].filter((places) => places.length > 1).flat());
}
